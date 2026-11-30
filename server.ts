import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitUntil } from '@vercel/functions';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { getStorageBucketName, getSupabaseAdmin } from './server/config.ts';
import {
  decryptField,
  encryptBuffer,
  encryptField,
  hmacId,
  isValidNationalId,
  normalizeDigits,
  normalizeJordanianPhone,
} from './server/crypto.ts';
import { detectFileTypeByMagicBytes, MAX_UPLOAD_BYTES } from './server/fileValidation.ts';
import { createImportRouter } from './server/importRoutes.ts';
import {
  deliverGrantRequestEmailWithRetry,
  deliverSubmissionEmailWithRetry,
} from './server/mailer.ts';
import { consumeHybridRateLimit, ensureBrowserCookie } from './server/rateLimit.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isServerless = Boolean(process.env.VERCEL);
const isProd = process.env.NODE_ENV === 'production' || isServerless;
const PORT = Number(process.env.PORT) || 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 4,
  },
});

interface EstablishmentRow {
  id: string;
  name_enc: string;
  commercial_address_enc: string;
  region_enc: string;
  capital_enc: string;
  phone_enc: string | null;
}

export async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Enforce HTTPS behind reverse proxy in production
  if (isProd) {
    app.use((req, res, next) => {
      const forwardedProto = req.headers['x-forwarded-proto'];
      const host = req.headers.host || '';
      const isLocal =
        host.startsWith('localhost') ||
        host.startsWith('127.0.0.1') ||
        host.startsWith('[::1]');

      if (!isLocal && forwardedProto === 'http') {
        if (req.path.startsWith('/api/')) {
          return res.status(403).json({ error: 'الاتصال الآمن HTTPS مطلوب' });
        }
        return res.redirect(301, `https://${host}${req.originalUrl}`);
      }
      return next();
    });
  }

  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com'],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: ["'self'"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
            },
          }
        : false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'no-referrer' },
      hsts: { maxAge: 31536000, includeSubDomains: true },
    }),
  );

  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/') || req.path === '/' || req.path === '/import') {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(express.json({ limit: '15mb' }));

  // Issue a signed HttpOnly browser identifier cookie on initial page load when absent
  app.get('/', (req: Request, res: Response, next: NextFunction) => {
    try {
      ensureBrowserCookie(req, res);
    } catch {
      // Allow page load even if DATA_KEY is not yet configured in local env
    }
    return next();
  });

  // Gate the hidden /import page unless IMPORT_ENABLED === 'true'
  app.get(['/import', '/import/*'], (_req, res, next) => {
    if (process.env.IMPORT_ENABLED !== 'true') {
      return res.status(404).type('text/plain').send('Not Found');
    }
    return next();
  });

  // Hidden /import API endpoints (gated by IMPORT_ENABLED & IMPORT_PASSCODE)
  app.use('/api/import', createImportRouter());

  // Public single-record lookup endpoint (hybrid rate limit: 7/hr & 21/day per browser, 35/hr & 100/day IP ceiling)
  app.post('/api/lookup', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rate = await consumeHybridRateLimit('lookup', req, res);
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'تجاوزت عدد المحاولات المسموح بها، يرجى المحاولة لاحقاً',
        });
      }

      const rawId = typeof req.body?.nationalId === 'string' ? req.body.nationalId : '';
      if (rawId.length > 32) {
        return res.status(400).json({
          error: 'يرجى إدخال رقم وطني صحيح مكوّن من 9 أرقام',
        });
      }

      const normalizedId = normalizeDigits(rawId);
      if (!isValidNationalId(normalizedId)) {
        return res.status(400).json({
          error: 'يرجى إدخال رقم وطني صحيح مكوّن من 9 أرقام',
        });
      }

      const docId = hmacId(normalizedId);
      const supabase = getSupabaseAdmin();

      const { data, error } = await supabase
        .from('establishments')
        .select('id, name_enc, commercial_address_enc, region_enc, capital_enc, phone_enc')
        .eq('id', docId)
        .maybeSingle<EstablishmentRow>();

      if (error) {
        throw new Error(`Supabase lookup query failed (${error.code || 'NO_CODE'}): ${error.message}`);
      }

      if (!data) {
        return res.status(404).json({
          found: false,
          message: 'نأسف - المنشأة غير مؤهلة للحصول على المنحة',
        });
      }

      // Decrypt public-display fields + registered phone for this single matched record only;
      // never decrypt or return authorizedPerson or registryNumber
      const name = decryptField(data.name_enc);
      const commercialAddress = decryptField(data.commercial_address_enc);
      const region = decryptField(data.region_enc);
      const capitalRaw = decryptField(data.capital_enc);
      const capital = Number(capitalRaw);
      const phone = data.phone_enc ? decryptField(data.phone_enc).trim() : null;

      return res.json({
        found: true,
        establishment: {
          name,
          commercialAddress,
          region,
          capital: Number.isFinite(capital) ? capital : capitalRaw,
          phone: phone && phone.length > 0 ? phone : null,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // Grant request endpoint without file upload (uses existing 'upload' rate limit counter)
  app.post('/api/request-grant', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rate = await consumeHybridRateLimit('upload', req, res);
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'تجاوزت عدد المحاولات المسموح بها، يرجى المحاولة لاحقاً',
        });
      }

      const rawId = typeof req.body?.nationalId === 'string' ? req.body.nationalId : '';
      if (rawId.length > 32) {
        return res.status(400).json({
          error: 'يرجى إدخال رقم وطني صحيح مكوّن من 9 أرقام',
        });
      }

      const normalizedId = normalizeDigits(rawId);
      if (!isValidNationalId(normalizedId)) {
        return res.status(400).json({
          error: 'يرجى إدخال رقم وطني صحيح مكوّن من 9 أرقام',
        });
      }

      const phoneOption = req.body?.phoneOption;
      if (phoneOption !== 'registered' && phoneOption !== 'alternative') {
        return res.status(400).json({
          error: 'يرجى اختيار طريقة تحديد رقم الهاتف للتواصل',
        });
      }

      let alternativePhoneNormalized: string | null = null;
      if (phoneOption === 'alternative') {
        const rawAlt =
          typeof req.body?.alternativePhone === 'string' ? req.body.alternativePhone : '';
        if (rawAlt.length > 32) {
          return res.status(400).json({
            error:
              'يرجى إدخال رقم هاتف أردني صحيح يبدأ بـ 07 ويتكون من 10 أرقام، أو بصيغة +9627XXXXXXXX',
          });
        }
        const check = normalizeJordanianPhone(rawAlt);
        if (!check.valid || !check.normalized) {
          return res.status(400).json({
            error:
              'يرجى إدخال رقم هاتف أردني صحيح يبدأ بـ 07 ويتكون من 10 أرقام، أو بصيغة +9627XXXXXXXX',
          });
        }
        alternativePhoneNormalized = check.normalized;
      }

      const docId = hmacId(normalizedId);
      const supabase = getSupabaseAdmin();

      const { data: estRow, error: estError } = await supabase
        .from('establishments')
        .select('id, name_enc, commercial_address_enc, region_enc, capital_enc, phone_enc')
        .eq('id', docId)
        .maybeSingle<EstablishmentRow>();

      if (estError) {
        throw new Error(
          `Supabase establishment verification failed (${estError.code || 'NO_CODE'}): ${estError.message}`,
        );
      }

      if (!estRow) {
        return res.status(404).json({
          error: 'المنشأة غير مؤهلة للحصول على المنحة',
        });
      }

      let chosenPhone: string | null = null;
      if (phoneOption === 'registered') {
        // Never trust any phone sent from the browser when 'registered' is chosen; decrypt server copy
        chosenPhone = estRow.phone_enc ? decryptField(estRow.phone_enc).trim() : null;
        if (!chosenPhone) {
          return res.status(400).json({
            error: 'لا يوجد رقم هاتف مسجل لهذه المنشأة، يرجى اختيار إدخال رقم هاتف بديل',
          });
        }
      } else {
        chosenPhone = alternativePhoneNormalized;
      }

      if (!chosenPhone) {
        return res.status(400).json({
          error: 'يرجى تحديد رقم هاتف للتواصل',
        });
      }

      const establishmentName = decryptField(estRow.name_enc);
      const region = decryptField(estRow.region_enc);
      const capital = decryptField(estRow.capital_enc);
      const submissionId = crypto.randomUUID();
      const requestedAtIso = new Date().toISOString();

      const { error: insertError } = await supabase.from('submissions').insert({
        id: submissionId,
        establishment_id: docId,
        file_path: null,
        original_mime_type: null,
        file_size_bytes: null,
        contact_phone_enc: encryptField(chosenPhone),
        phone_source: phoneOption,
        email_failed: false,
        created_at: requestedAtIso,
      });

      if (insertError) {
        throw new Error(
          `Supabase grant request insert failed (${insertError.code || 'NO_CODE'}): ${insertError.message}`,
        );
      }

      // On Vercel serverless, keep the function alive in the background via waitUntil() so the user
      // gets an instant confirmation response while email delivery + DB status update finish safely.
      const deliveryPromise = deliverGrantRequestEmailWithRetry({
        submissionId,
        establishmentName,
        nationalId: normalizedId,
        region,
        capital,
        contactPhone: chosenPhone,
        phoneSource: phoneOption,
        requestedAtIso,
      }).catch(() => {
        console.error('[mailer] Unexpected async delivery error for submission:', submissionId);
      });

      if (isServerless) {
        waitUntil(deliveryPromise);
      }

      return res.json({
        success: true,
        message:
          'تم استلام طلبك بنجاح. سيتم التواصل معك على الرقم الذي اخترته لإتمام إجراءات صرف المنحة.',
      });
    } catch (err) {
      return next(err);
    }
  });

  // Upload document endpoint (gated behind UPLOAD_ENABLED === 'true', returns 404 otherwise)
  app.post(
    '/api/upload',
    (req: Request, res: Response, next: NextFunction) => {
      if (process.env.UPLOAD_ENABLED !== 'true') {
        return res.status(404).json({ error: 'Not found' });
      }
      return next();
    },
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rate = await consumeHybridRateLimit('upload', req, res);
        if (!rate.allowed) {
          return res.status(429).json({
            error: 'تجاوزت عدد المحاولات المسموح بها، يرجى المحاولة لاحقاً',
          });
        }
        return next();
      } catch (err) {
        return next(err);
      }
    },
    upload.single('document'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawId = typeof req.body?.nationalId === 'string' ? req.body.nationalId : '';
        if (rawId.length > 32) {
          return res.status(400).json({
            error: 'يرجى إدخال رقم وطني صحيح مكوّن من 9 أرقام',
          });
        }

        const normalizedId = normalizeDigits(rawId);
        if (!isValidNationalId(normalizedId)) {
          return res.status(400).json({
            error: 'يرجى إدخال رقم وطني صحيح مكوّن من 9 أرقام',
          });
        }

        const rawContactPhone =
          typeof req.body?.contactPhone === 'string' ? req.body.contactPhone : '';
        if (rawContactPhone.length > 32) {
          return res.status(400).json({
            error:
              'يرجى إدخال رقم هاتف أردني صحيح يبدأ بـ 07 ويتكون من 10 أرقام، أو بصيغة +9627XXXXXXXX',
          });
        }

        const phoneCheck = normalizeJordanianPhone(rawContactPhone);
        if (!phoneCheck.valid) {
          return res.status(400).json({
            error:
              'يرجى إدخال رقم هاتف أردني صحيح يبدأ بـ 07 ويتكون من 10 أرقام، أو بصيغة +9627XXXXXXXX',
          });
        }

        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          return res.status(400).json({
            error: 'يرجى إرفاق ملف السجل التجاري (PDF أو JPG أو PNG بحد أقصى 5 ميجابايت)',
          });
        }

        if (file.buffer.length > MAX_UPLOAD_BYTES) {
          return res.status(400).json({
            error: 'حجم الملف يتجاوز الحد الأقصى المسموح به (5 ميجابايت)',
          });
        }

        const detected = detectFileTypeByMagicBytes(file.buffer);
        if (!detected) {
          return res.status(400).json({
            error: 'نوع الملف غير مدعوم. يُسمح فقط بملفات PDF أو JPG أو PNG',
          });
        }

        const docId = hmacId(normalizedId);
        const supabase = getSupabaseAdmin();

        const { data: estRow, error: estError } = await supabase
          .from('establishments')
          .select('id, name_enc, commercial_address_enc, region_enc, capital_enc')
          .eq('id', docId)
          .maybeSingle<EstablishmentRow>();

        if (estError) {
          throw new Error(`Supabase establishment verification failed (${estError.code || 'NO_CODE'}): ${estError.message}`);
        }

        if (!estRow) {
          return res.status(404).json({
            error: 'المنشأة غير مؤهلة للحصول على المنحة',
          });
        }

        const establishmentName = decryptField(estRow.name_enc);
        const region = decryptField(estRow.region_enc);
        const capital = decryptField(estRow.capital_enc);

        const encryptedFileBuffer = encryptBuffer(file.buffer);
        const submissionId = crypto.randomUUID();
        const filePath = `submissions/${docId}/${submissionId}.enc`;
        const uploadedAtIso = new Date().toISOString();

        const { error: uploadError } = await supabase.storage
          .from(getStorageBucketName())
          .upload(filePath, encryptedFileBuffer, {
            contentType: 'application/octet-stream',
            upsert: false,
          });

        if (uploadError) {
          throw new Error('Supabase encrypted file upload failed');
        }

        const contactPhoneEnc = phoneCheck.normalized
          ? encryptField(phoneCheck.normalized)
          : null;

        const { error: insertError } = await supabase.from('submissions').insert({
          id: submissionId,
          establishment_id: docId,
          file_path: filePath,
          original_mime_type: detected.mime,
          file_size_bytes: file.buffer.length,
          contact_phone_enc: contactPhoneEnc,
          email_failed: false,
          created_at: uploadedAtIso,
        });

        if (insertError) {
          // Best-effort cleanup of orphaned encrypted file if DB record fails
          await supabase.storage.from(getStorageBucketName()).remove([filePath]);
          throw new Error('Supabase submission insert failed');
        }

        await deliverSubmissionEmailWithRetry({
          submissionId,
          establishmentName,
          nationalId: normalizedId,
          region,
          capital,
          contactPhone: phoneCheck.normalized,
          uploadedAtIso,
          filePath,
          filename: `commercial-registry-${normalizedId}.${detected.ext}`,
          mimeType: detected.mime,
          plainFileBuffer: file.buffer,
        });

        return res.json({
          success: true,
          message:
            'تم استلام الملف بنجاح. سيتم التحقق من صحة البيانات والتواصل مع مالك المؤسسة لإتمام إجراءات صرف المنحة.',
        });
      } catch (err) {
        return next(err);
      }
    },
  );

  // Reject any unknown /api/* route cleanly without leaking internals
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'المسار غير موجود' });
  });

  if (!isProd && !isServerless) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidateFromCwd = path.resolve(process.cwd(), 'dist');
    const candidateFromDir = path.resolve(__dirname, 'dist');
    const distDir = fs.existsSync(path.join(candidateFromCwd, 'index.html'))
      ? candidateFromCwd
      : candidateFromDir;

    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
      }),
    );
    app.use(express.static(distDir, { index: false, maxAge: '1d' }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Global error handler — never leak stack traces or internal errors
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          error: 'حجم الملف يتجاوز الحد الأقصى المسموح به (5 ميجابايت)',
        });
      }
      return res.status(400).json({
        error: 'تعذر قراءة الملف المرفوع، يرجى المحاولة مرة أخرى',
      });
    }

    if (err instanceof SyntaxError) {
      return res.status(400).json({
        error: 'تنسيق الطلب غير صالح',
      });
    }

    const errorMsg = err instanceof Error ? `${err.name}: ${err.message}` : 'UnknownError';
    console.error('[server] Request failed:', errorMsg);

    return res.status(500).json({
      error: 'حدث خطأ في الخادم أثناء معالجة الطلب، يرجى المحاولة لاحقاً',
    });
  });

  return app;
}

if (!isServerless) {
  createApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`Server listening on port ${PORT}`);
      });
    })
    .catch((err) => {
      console.error('[server] Fatal startup error:', err instanceof Error ? err.name : 'Error');
      process.exit(1);
    });
}
