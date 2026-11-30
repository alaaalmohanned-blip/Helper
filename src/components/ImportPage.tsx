import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, FileSpreadsheet, Lock, Upload } from 'lucide-react';

interface ImportResult {
  imported: number;
  skippedCount: number;
  skipped: Array<{ row: number; reason: string }>;
}

export default function ImportPage() {
  const [status, setStatus] = useState<'checking' | 'disabled' | 'ready'>('checking');
  const [passcode, setPasscode] = useState('');
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [rawInput, setRawInput] = useState('');
  const [inputMode, setInputMode] = useState<'csv' | 'json'>('csv');
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/import/status', { method: 'GET' })
      .then((res) => {
        if (!active) return;
        setStatus(res.ok ? 'ready' : 'disabled');
      })
      .catch(() => {
        if (!active) return;
        setStatus('disabled');
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/import/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });

      if (res.status === 404) {
        setStatus('disabled');
        return;
      }

      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'تعذر التحقق من رمز المرور');
        return;
      }

      setAuthToken(data.token);
      setPasscode('');
    } catch {
      setAuthError('حدث خطأ في الاتصال بالخادم');
    } finally {
      setAuthLoading(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportResult(null);
    setSelectedFileName(file.name);
    if (file.name.toLowerCase().endsWith('.json')) {
      setInputMode('json');
    } else {
      setInputMode('csv');
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawInput(reader.result);
      }
    };
    reader.onerror = () => {
      setImportError('تعذر قراءة الملف المحدد');
    };
    reader.readAsText(file, 'UTF-8');
  }

  async function handleImportSubmit(e: FormEvent) {
    e.preventDefault();
    if (!authToken) return;
    setImportError(null);
    setImportResult(null);

    const trimmed = rawInput.trim();
    if (!trimmed) {
      setImportError('يرجى اختيار ملف أو لصق البيانات قبل الاستيراد');
      return;
    }

    let payload: Record<string, unknown>;
    if (inputMode === 'json') {
      try {
        const parsed = JSON.parse(trimmed);
        if (!Array.isArray(parsed)) {
          setImportError('يجب أن يحتوي ملف JSON على مصفوفة من السجلات');
          return;
        }
        payload = { records: parsed };
      } catch {
        setImportError('تنسيق JSON غير صالح');
        return;
      }
    } else {
      payload = { csvText: trimmed };
    }

    setImportLoading(true);
    try {
      const res = await fetch('/api/import/records', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });

      if (res.status === 404) {
        setStatus('disabled');
        return;
      }

      const data = (await res.json().catch(() => ({}))) as Partial<ImportResult> & {
        error?: string;
      };

      if (res.status === 401) {
        setAuthToken(null);
        setAuthError(data.error || 'انتهت الجلسة، يرجى إدخال رمز المرور مجدداً');
        return;
      }

      if (!res.ok) {
        setImportError(data.error || 'تعذر استيراد البيانات');
        return;
      }

      setImportResult({
        imported: data.imported ?? 0,
        skippedCount: data.skippedCount ?? 0,
        skipped: data.skipped ?? [],
      });
    } catch {
      setImportError('حدث خطأ في الاتصال بالخادم أثناء الاستيراد');
    } finally {
      setImportLoading(false);
    }
  }

  if (status === 'checking') {
    return (
      <div className="min-h-screen bg-[#F6F8F7] flex items-center justify-center p-6">
        <p className="text-sm text-[#4B5E58]">جاري التحقق...</p>
      </div>
    );
  }

  if (status === 'disabled') {
    return (
      <div className="min-h-screen bg-[#F6F8F7] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#DDE5E2] rounded-xl p-8 text-center">
          <p className="text-3xl font-bold text-[#13201C] tabular-nums mb-2">404</p>
          <p className="text-base text-[#4B5E58] mb-6">الصفحة المطلوبة غير متوفرة</p>
          <a
            href="/"
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-[#0b6e5b] text-white text-sm font-semibold hover:bg-[#095849] transition-colors"
          >
            العودة إلى منصة الاستعلام
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F8F7] py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto">
        <header className="mb-8 pb-5 border-b border-[#DDE5E2] flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#13201C]">
              استيراد بيانات المنشآت إلى قاعدة البيانات
            </h1>
            <p className="text-sm text-[#4B5E58] mt-1">
              يتم تشفير جميع الحقول بـ AES-256-GCM وتجزئة الرقم الوطني بـ HMAC-SHA256 على الخادم قبل الحفظ.
            </p>
          </div>
          <a
            href="/"
            className="text-sm font-medium text-[#0b6e5b] hover:underline whitespace-nowrap shrink-0"
          >
            العودة للرئيسية
          </a>
        </header>

        {!authToken ? (
          <div className="bg-white border border-[#DDE5E2] rounded-xl p-6 sm:p-8 max-w-md mx-auto">
            <div className="flex items-center gap-2.5 text-[#13201C] mb-4">
              <Lock className="w-5 h-5 text-[#0b6e5b]" />
              <h2 className="text-lg font-bold">التحقق من صلاحية الاستيراد</h2>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="import-passcode"
                  className="block text-sm font-semibold text-[#13201C] mb-1.5"
                >
                  رمز المرور
                </label>
                <input
                  id="import-passcode"
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  required
                  autoComplete="off"
                  className="w-full h-11 px-3.5 rounded-lg border border-[#CBD6D2] bg-white text-[#13201C] text-base focus:outline-none focus:border-[#0b6e5b] focus:ring-2 focus:ring-[#0b6e5b]/15"
                />
              </div>

              {authError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 p-3.5 rounded-lg bg-[#FDF2F2] border border-[#F3C6C6] text-[#9B1C1C] text-sm"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full h-11 rounded-lg bg-[#0b6e5b] text-white font-semibold text-sm hover:bg-[#095849] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {authLoading ? 'جاري التحقق...' : 'متابعة'}
              </button>
            </form>
          </div>
        ) : (
          <div className="bg-white border border-[#DDE5E2] rounded-xl p-6 sm:p-8 space-y-6">
            <div className="bg-[#F6F8F7] border border-[#DDE5E2] rounded-lg p-4 text-sm text-[#31423D] space-y-1.5">
              <p className="font-semibold text-[#13201C]">الأعمدة المطلوبة في ملف CSV أو JSON:</p>
              <p className="leading-relaxed">
                <span className="font-mono text-xs bg-white px-1.5 py-0.5 rounded border border-[#DDE5E2]">
                  nationalId, name, commercialAddress, region, capital
                </span>{' '}
                (وأعمدة اختيارية مشفرة:{' '}
                <span className="font-mono text-xs bg-white px-1.5 py-0.5 rounded border border-[#DDE5E2]">
                  phone, authorizedPerson, registryNumber
                </span>
                ). تُقبل أيضاً الترويسات العربية مثل: الرقم الوطني، اسم المنشأة، العنوان التجاري، المنطقة، رأس المال.
              </p>
            </div>

            <form onSubmit={handleImportSubmit} className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-1 p-1 bg-[#F1F5F3] rounded-lg border border-[#DDE5E2]">
                  <button
                    type="button"
                    onClick={() => setInputMode('csv')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      inputMode === 'csv'
                        ? 'bg-white text-[#13201C] shadow-xs'
                        : 'text-[#4B5E58] hover:text-[#13201C]'
                    }`}
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputMode('json')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      inputMode === 'json'
                        ? 'bg-white text-[#13201C] shadow-xs'
                        : 'text-[#4B5E58] hover:text-[#13201C]'
                    }`}
                  >
                    JSON
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#CBD6D2] bg-white hover:bg-[#F6F8F7] text-sm font-medium text-[#13201C] cursor-pointer transition-colors">
                  <FileSpreadsheet className="w-4 h-4 text-[#0b6e5b]" />
                  <span>{selectedFileName ? selectedFileName : 'اختيار ملف CSV / JSON'}</span>
                  <input
                    type="file"
                    accept=".csv,.json,text/csv,application/json"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>

              <div>
                <label htmlFor="import-data" className="block text-sm font-semibold text-[#13201C] mb-1.5">
                  محتوى البيانات
                </label>
                <textarea
                  id="import-data"
                  dir="ltr"
                  rows={10}
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  placeholder={
                    inputMode === 'csv'
                      ? 'nationalId,name,commercialAddress,region,capital,phone,authorizedPerson,registryNumber\n200123456,شركة المثال,المفرق - الوسط التجاري,المفرق,1000,0790000000,محمد أحمد,12345'
                      : '[{"nationalId":"200123456","name":"شركة المثال","commercialAddress":"المفرق - الوسط التجاري","region":"المفرق","capital":1000}]'
                  }
                  className="w-full p-3.5 rounded-lg border border-[#CBD6D2] bg-white text-[#13201C] font-mono text-xs leading-relaxed focus:outline-none focus:border-[#0b6e5b] focus:ring-2 focus:ring-[#0b6e5b]/15"
                />
              </div>

              {importError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 p-3.5 rounded-lg bg-[#FDF2F2] border border-[#F3C6C6] text-[#9B1C1C] text-sm"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importError}</span>
                </div>
              )}

              {importResult && (
                <div
                  role="status"
                  className="p-4 rounded-lg bg-[#EEF6F4] border border-[#C8E2DA] text-[#0b6e5b] text-sm space-y-2"
                >
                  <div className="flex items-center gap-2 font-bold">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      تم استيراد/تحديث {importResult.imported} منشأة بنجاح
                      {importResult.skippedCount > 0
                        ? ` (تم تجاوز ${importResult.skippedCount} سجل غير صالح)`
                        : ''}
                      .
                    </span>
                  </div>
                  {importResult.skipped.length > 0 && (
                    <ul className="list-disc list-inside text-xs text-[#31423D] space-y-0.5">
                      {importResult.skipped.map((item) => (
                        <li key={`${item.row}-${item.reason}`}>
                          سطر {item.row}: {item.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={importLoading}
                className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-lg bg-[#0b6e5b] text-white font-semibold text-sm hover:bg-[#095849] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>{importLoading ? 'جاري التشفير والحفظ...' : 'بدء الاستيراد'}</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
