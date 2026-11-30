import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getImportSigningKey, getSupabaseAdmin } from './config.ts';
import {
  encryptField,
  hmacId,
  isValidNationalId,
  normalizeDigits,
  timingSafeCompareSecret,
} from './crypto.ts';
import {
  checkImportAuthRateLimit,
  extractClientIp,
  recordImportAuthFailure,
} from './rateLimit.ts';

const TOKEN_TTL_MS = 30 * 60 * 1000;

function isImportEnabled(): boolean {
  return process.env.IMPORT_ENABLED === 'true';
}

export function requireImportEnabled(_req: Request, res: Response, next: NextFunction) {
  if (!isImportEnabled()) {
    return res.status(404).json({ error: 'Not found' });
  }
  return next();
}

function createImportToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      scope: 'import',
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(12).toString('hex'),
    }),
    'utf8',
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', getImportSigningKey())
    .update(payload)
    .digest('base64url');

  return `${payload}.${sig}`;
}

function verifyImportToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [payload, sig] = parts;
  if (!payload || !sig) {
    return false;
  }

  const expectedSig = crypto
    .createHmac('sha256', getImportSigningKey())
    .update(payload)
    .digest('base64url');

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      scope?: string;
      exp?: number;
    };
    return parsed.scope === 'import' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function requireImportAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'غير مصرح بالوصول' });
  }
  const token = authHeader.slice(7).trim();
  if (!verifyImportToken(token)) {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة أو الرمز غير صالح' });
  }
  return next();
}

function parseCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  return rows;
}

const HEADER_ALIASES: Record<string, string> = {
  nationalid: 'nationalId',
  national_id: 'nationalId',
  id: 'nationalId',
  'الرقم الوطني': 'nationalId',
  'الرقم الوطني للمنشأة': 'nationalId',
  name: 'name',
  establishment_name: 'name',
  'الاسم': 'name',
  'اسم المنشأة': 'name',
  'اسم المؤسسة': 'name',
  commercialaddress: 'commercialAddress',
  commercial_address: 'commercialAddress',
  tradename: 'commercialAddress',
  trade_name: 'commercialAddress',
  'العنوان التجاري': 'commercialAddress',
  'الاسم التجاري': 'commercialAddress',
  region: 'region',
  governorate: 'region',
  'المنطقة': 'region',
  'المحافظة': 'region',
  'اللواء': 'region',
  capital: 'capital',
  'رأس المال': 'capital',
  'راس المال': 'capital',
  phone: 'phone',
  mobile: 'phone',
  'الهاتف': 'phone',
  'رقم الهاتف': 'phone',
  'الموبايل': 'phone',
  authorizedperson: 'authorizedPerson',
  authorized_person: 'authorizedPerson',
  owner: 'authorizedPerson',
  'المفوض': 'authorizedPerson',
  'المفوض بالتوقيع': 'authorizedPerson',
  'مالك المؤسسة': 'authorizedPerson',
  registrynumber: 'registryNumber',
  registry_number: 'registryNumber',
  'رقم السجل': 'registryNumber',
  'رقم السجل التجاري': 'registryNumber',
};

function mapHeaderName(raw: string): string {
  const cleaned = raw.trim().replace(/^\uFEFF/, '');
  const lower = cleaned.toLowerCase();
  return HEADER_ALIASES[cleaned] ?? HEADER_ALIASES[lower] ?? cleaned;
}

interface RawImportRecord {
  nationalId?: unknown;
  name?: unknown;
  commercialAddress?: unknown;
  region?: unknown;
  capital?: unknown;
  phone?: unknown;
  authorizedPerson?: unknown;
  registryNumber?: unknown;
}

function csvToObjects(csvText: string): RawImportRecord[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return [];
  }
  const headers = rows[0].map(mapHeaderName);
  const objects: RawImportRecord[] = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j];
      if (key) {
        obj[key] = row[j] ?? '';
      }
    }
    objects.push(obj);
  }
  return objects;
}

export function createImportRouter() {
  const router = express.Router();

  router.use(requireImportEnabled);

  router.get('/status', (_req, res) => {
    res.json({ enabled: true });
  });

  router.post('/auth', async (req, res, next) => {
    try {
      const clientIp = extractClientIp(req);
      const allowed = await checkImportAuthRateLimit(clientIp);
      if (!allowed) {
        return res.status(429).json({
          error: 'تجاوزت عدد المحاولات المسموح بها، يرجى المحاولة لاحقاً',
        });
      }

      const expectedPasscode = process.env.IMPORT_PASSCODE?.trim();
      if (!expectedPasscode) {
        return res.status(503).json({
          error: 'لم يتم إعداد رمز الاستيراد على الخادم',
        });
      }

      const provided = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      if (!provided || !timingSafeCompareSecret(provided, expectedPasscode)) {
        await recordImportAuthFailure(clientIp);
        return res.status(401).json({
          error: 'رمز المرور غير صحيح',
        });
      }

      const token = createImportToken();
      return res.json({ token });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/records', requireImportAuth, async (req, res, next) => {
    try {
      let rawList: RawImportRecord[] = [];

      if (typeof req.body?.csvText === 'string' && req.body.csvText.trim().length > 0) {
        rawList = csvToObjects(req.body.csvText);
      } else if (Array.isArray(req.body?.records)) {
        rawList = req.body.records as RawImportRecord[];
      } else {
        return res.status(400).json({
          error: 'يرجى إرسال بيانات CSV أو JSON صالحة للاستيراد',
        });
      }

      if (rawList.length === 0) {
        return res.status(400).json({
          error: 'لم يتم العثور على سجلات صالحة في الملف',
        });
      }

      if (rawList.length > 10000) {
        return res.status(400).json({
          error: 'الحد الأقصى للاستيراد في الدفعة الواحدة هو 10,000 سجل',
        });
      }

      const skipped: Array<{ row: number; reason: string }> = [];
      const rowsToUpsert: Array<{
        id: string;
        name_enc: string;
        commercial_address_enc: string;
        region_enc: string;
        capital_enc: string;
        phone_enc: string | null;
        authorized_person_enc: string | null;
        registry_number_enc: string | null;
        updated_at: string;
      }> = [];

      const nowIso = new Date().toISOString();
      const seenIds = new Set<string>();

      for (let i = 0; i < rawList.length; i++) {
        const rec = rawList[i] ?? {};
        const rowNum = i + 1;

        const rawId = String(rec.nationalId ?? '');
        const normalizedId = normalizeDigits(rawId);
        if (!isValidNationalId(normalizedId)) {
          skipped.push({ row: rowNum, reason: 'رقم وطني غير صالح (يجب أن يكون 9 أرقام)' });
          continue;
        }

        const name = String(rec.name ?? '').trim();
        const commercialAddress = String(rec.commercialAddress ?? '').trim();
        const region = String(rec.region ?? '').trim();
        const capitalNormalized = normalizeDigits(String(rec.capital ?? '')).replace(/,/g, '');
        const capitalNumber = Number(capitalNormalized);

        if (!name || !commercialAddress || !region) {
          skipped.push({ row: rowNum, reason: 'حقول الاسم أو العنوان التجاري أو المنطقة ناقصة' });
          continue;
        }

        if (!Number.isFinite(capitalNumber) || capitalNumber < 0) {
          skipped.push({ row: rowNum, reason: 'قيمة رأس المال غير صالحة' });
          continue;
        }

        const docId = hmacId(normalizedId);
        if (seenIds.has(docId)) {
          skipped.push({ row: rowNum, reason: 'رقم وطني مكرر ضمن نفس الملف' });
          continue;
        }
        seenIds.add(docId);

        const phone = String(rec.phone ?? '').trim();
        const authorizedPerson = String(rec.authorizedPerson ?? '').trim();
        const registryNumber = String(rec.registryNumber ?? '').trim();

        rowsToUpsert.push({
          id: docId,
          name_enc: encryptField(name),
          commercial_address_enc: encryptField(commercialAddress),
          region_enc: encryptField(region),
          capital_enc: encryptField(String(capitalNumber)),
          phone_enc: phone ? encryptField(phone) : null,
          authorized_person_enc: authorizedPerson ? encryptField(authorizedPerson) : null,
          registry_number_enc: registryNumber ? encryptField(registryNumber) : null,
          updated_at: nowIso,
        });
      }

      if (rowsToUpsert.length === 0) {
        return res.status(400).json({
          error: 'جميع السجلات غير صالحة للاستيراد',
          skipped: skipped.slice(0, 25),
        });
      }

      const supabase = getSupabaseAdmin();
      const BATCH_SIZE = 200;

      for (let start = 0; start < rowsToUpsert.length; start += BATCH_SIZE) {
        const batch = rowsToUpsert.slice(start, start + BATCH_SIZE);
        const { error } = await supabase
          .from('establishments')
          .upsert(batch, { onConflict: 'id' });

        if (error) {
          throw new Error(`Supabase establishment upsert failed (${error.code || 'NO_CODE'}): ${error.message}`);
        }
      }

      return res.json({
        imported: rowsToUpsert.length,
        skippedCount: skipped.length,
        skipped: skipped.slice(0, 25),
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
