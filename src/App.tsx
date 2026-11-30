import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUp,
  BadgeCheck,
  Building2,
  CheckCircle2,
  FileCheck2,
  FileText,
  FileUp,
  Lock,
  Phone,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  Wallet,
  XCircle,
  Zap,
} from 'lucide-react';
import ImportPage from './components/ImportPage';
import {
  isValidNationalId,
  normalizeDigits,
  normalizeJordanianPhone,
} from './utils/digits';

interface EstablishmentPublic {
  name: string;
  commercialAddress: string;
  region: string;
  capital: number | string;
  phone: string | null;
}

const SHOW_LEGACY_UPLOAD = false;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

const PRIMARY_BUTTON_CLASS =
  'h-[52px] px-[24px] rounded-[14px] bg-gradient-to-b from-[#0B6E5B] to-[#08594A] hover:from-[#096150] hover:to-[#074D40] active:scale-[0.99] disabled:opacity-60 text-[#FFFFFF] font-bold text-[16px] inline-flex items-center justify-center gap-[8px] whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer';

const COMPACT_PRIMARY_BUTTON_CLASS =
  'w-full h-[48px] px-[20px] rounded-[12px] bg-gradient-to-b from-[#0B6E5B] to-[#08594A] hover:from-[#096150] hover:to-[#074D40] active:scale-[0.99] disabled:opacity-60 text-[#FFFFFF] font-bold text-[15px] inline-flex items-center justify-center gap-[8px] whitespace-nowrap transition-all duration-150 cursor-pointer';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function RevealBlock({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(() => prefersReducedMotion());

  useEffect(() => {
    if (visible) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.01, rootMargin: '200px 0px 200px 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div ref={ref} className={`reveal-section ${visible ? 'is-visible' : ''} ${className}`}>
      {children}
    </div>
  );
}

export default function App() {
  if (typeof window !== 'undefined' && window.location.pathname === '/import') {
    return <ImportPage />;
  }

  return <GrantLookupPortal />;
}

function GrantLookupPortal() {
  const [nationalIdInput, setNationalIdInput] = useState('');
  const [verifiedNationalId, setVerifiedNationalId] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [notEligibleMessage, setNotEligibleMessage] = useState<string | null>(null);
  const [establishment, setEstablishment] = useState<EstablishmentPublic | null>(null);

  // Grant request state
  const [showGrantForm, setShowGrantForm] = useState(false);
  const [phoneOption, setPhoneOption] = useState<'registered' | 'alternative'>('registered');
  const [alternativePhoneInput, setAlternativePhoneInput] = useState('');
  const [grantLoading, setGrantLoading] = useState(false);
  const [grantError, setGrantError] = useState<string | null>(null);
  const [grantSuccess, setGrantSuccess] = useState<string | null>(null);

  // Legacy upload state (hidden when SHOW_LEGACY_UPLOAD is false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [contactPhoneInput, setContactPhoneInput] = useState('');
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const lookupCardRef = useRef<HTMLDivElement | null>(null);
  const lookupInputRef = useRef<HTMLInputElement | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);
  const eligibilityBoxRef = useRef<HTMLDivElement | null>(null);
  const grantFormRef = useRef<HTMLFormElement | null>(null);
  const grantSuccessRef = useRef<HTMLDivElement | null>(null);

  function scrollToElement(el: HTMLElement | null, block: ScrollLogicalPosition = 'start') {
    if (!el) return;
    el.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block,
    });
  }

  function scrollToResult(target: 'eligible' | 'not-eligible') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        scrollToElement(
          target === 'eligible'
            ? (eligibilityBoxRef.current ?? resultSectionRef.current)
            : resultSectionRef.current,
          'start',
        );
      });
    });
  }

  useEffect(() => {
    if (!showGrantForm) return;
    window.requestAnimationFrame(() => {
      scrollToElement(grantFormRef.current, 'start');
    });
  }, [showGrantForm]);

  useEffect(() => {
    if (!grantSuccess) return;
    window.requestAnimationFrame(() => {
      scrollToElement(grantSuccessRef.current, 'center');
    });
  }, [grantSuccess]);

  function scrollToLookup() {
    lookupCardRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center',
    });
    window.setTimeout(() => {
      lookupInputRef.current?.focus({ preventScroll: true });
    }, 300);
  }

  async function handleLookupSubmit(e: FormEvent) {
    e.preventDefault();
    setLookupError(null);
    setNotEligibleMessage(null);
    setGrantError(null);
    setGrantSuccess(null);
    setShowGrantForm(false);
    setUploadError(null);
    setUploadSuccess(null);

    const normalized = normalizeDigits(nationalIdInput);
    if (!isValidNationalId(normalized)) {
      setEstablishment(null);
      setVerifiedNationalId(null);
      setLookupError('يرجى إدخال رقم وطني صحيح مكوّن من 9 أرقام');
      return;
    }

    setLookupLoading(true);
    try {
      const response = await fetch('/api/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nationalId: normalized }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        found?: boolean;
        establishment?: EstablishmentPublic;
        message?: string;
        error?: string;
      };

      if (response.status === 429) {
        setEstablishment(null);
        setVerifiedNationalId(null);
        setLookupError(data.error || 'تجاوزت عدد المحاولات المسموح بها، يرجى المحاولة لاحقاً');
        return;
      }

      if (response.status === 404 || data.found === false) {
        setEstablishment(null);
        setVerifiedNationalId(null);
        setNotEligibleMessage(data.message || 'نأسف - المنشأة غير مؤهلة للحصول على المنحة');
        scrollToResult('not-eligible');
        return;
      }

      if (!response.ok || !data.establishment) {
        setEstablishment(null);
        setVerifiedNationalId(null);
        setLookupError(data.error || 'تعذر إتمام الاستعلام، يرجى المحاولة لاحقاً');
        return;
      }

      setVerifiedNationalId(normalized);
      setEstablishment(data.establishment);
      setPhoneOption(data.establishment.phone ? 'registered' : 'alternative');
      setAlternativePhoneInput('');
      setSelectedFile(null);
      setContactPhoneInput('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      scrollToResult('eligible');
    } catch {
      setEstablishment(null);
      setVerifiedNationalId(null);
      setLookupError('تعذر الاتصال بالخادم، يرجى التحقق من الشبكة والمحاولة لاحقاً');
    } finally {
      setLookupLoading(false);
    }
  }

  async function handleGrantRequestSubmit(e: FormEvent) {
    e.preventDefault();
    if (!verifiedNationalId || !establishment) return;

    setGrantError(null);
    setGrantSuccess(null);

    let alternativeNormalized: string | undefined;
    if (phoneOption === 'alternative') {
      const check = normalizeJordanianPhone(alternativePhoneInput);
      if (!check.valid || !check.normalized) {
        setGrantError(
          'يرجى إدخال رقم هاتف أردني صحيح يبدأ بـ 07 ويتكون من 10 أرقام، أو بصيغة +9627XXXXXXXX',
        );
        return;
      }
      alternativeNormalized = check.normalized;
    } else if (!establishment.phone) {
      setGrantError('لا يوجد رقم هاتف مسجل لهذه المنشأة، يرجى اختيار إدخال رقم هاتف بديل');
      return;
    }

    setGrantLoading(true);
    try {
      const response = await fetch('/api/request-grant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nationalId: verifiedNationalId,
          phoneOption,
          ...(phoneOption === 'alternative' ? { alternativePhone: alternativeNormalized } : {}),
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };

      if (response.status === 429) {
        setGrantError(data.error || 'تجاوزت عدد المحاولات المسموح بها، يرجى المحاولة لاحقاً');
        return;
      }

      if (!response.ok || !data.success) {
        setGrantError(data.error || 'تعذر إرسال طلب المنحة، يرجى المحاولة مرة أخرى');
        return;
      }

      setGrantSuccess(
        data.message ||
          'تم استلام طلبك بنجاح. سيتم التواصل معك على الرقم الذي اخترته لإتمام إجراءات صرف المنحة.',
      );
      if (phoneOption === 'alternative') {
        setAlternativePhoneInput('');
      }
    } catch {
      setGrantError('تعذر الاتصال بالخادم أثناء إرسال الطلب، يرجى المحاولة لاحقاً');
    } finally {
      setGrantLoading(false);
    }
  }

  function handleFileSelection(e: ChangeEvent<HTMLInputElement>) {
    setUploadError(null);
    setUploadSuccess(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const lowerName = file.name.toLowerCase();
    const dotIndex = lowerName.lastIndexOf('.');
    const ext = dotIndex >= 0 ? lowerName.slice(dotIndex) : '';

    if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIME_TYPES.has(file.type)) {
      setSelectedFile(null);
      e.target.value = '';
      setUploadError('نوع الملف غير مدعوم. يُسمح فقط بملفات PDF أو JPG أو PNG');
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setSelectedFile(null);
      e.target.value = '';
      setUploadError('حجم الملف يتجاوز الحد الأقصى المسموح به (5 ميجابايت)');
      return;
    }

    setSelectedFile(file);
  }

  async function handleUploadSubmit(e: FormEvent) {
    e.preventDefault();
    if (!verifiedNationalId || !establishment) return;

    setUploadError(null);
    setUploadSuccess(null);

    if (!selectedFile) {
      setUploadError('يرجى اختيار ملف السجل التجاري أولاً');
      return;
    }

    if (selectedFile.size > MAX_FILE_BYTES) {
      setUploadError('حجم الملف يتجاوز الحد الأقصى المسموح به (5 ميجابايت)');
      return;
    }

    const phoneCheck = normalizeJordanianPhone(contactPhoneInput);
    if (!phoneCheck.valid) {
      setUploadError(
        'يرجى إدخال رقم هاتف أردني صحيح يبدأ بـ 07 ويتكون من 10 أرقام، أو بصيغة +9627XXXXXXXX',
      );
      return;
    }

    const formData = new FormData();
    formData.append('nationalId', verifiedNationalId);
    formData.append('document', selectedFile);
    if (phoneCheck.normalized) {
      formData.append('contactPhone', phoneCheck.normalized);
    }

    setUploadLoading(true);
    try {
      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      });

      const data = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };

      if (response.status === 429) {
        setUploadError(data.error || 'تجاوزت عدد المحاولات المسموح بها، يرجى المحاولة لاحقاً');
        return;
      }

      if (!response.ok || !data.success) {
        setUploadError(data.error || 'تعذر رفع الملف، يرجى التأكد من صحة الملف والمحاولة مرة أخرى');
        return;
      }

      setUploadSuccess(
        data.message ||
          'تم استلام الملف بنجاح. سيتم التحقق من صحة البيانات والتواصل مع مالك المؤسسة لإتمام إجراءات صرف المنحة.',
      );
      setSelectedFile(null);
      setContactPhoneInput('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch {
      setUploadError('تعذر الاتصال بالخادم أثناء رفع الملف، يرجى المحاولة لاحقاً');
    } finally {
      setUploadLoading(false);
    }
  }

  const numericCapital =
    establishment !== null ? Number(establishment.capital) : Number.NaN;
  const showCapitalWarning = Number.isFinite(numericCapital) && numericCapital > 1000;
  const hasLookupOutput = Boolean(notEligibleMessage || establishment);

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFFFF] text-[#12302A] overflow-x-hidden">
      {/* 1) Sticky Top Bar */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#D9E7E1]">
        <div className="max-w-[1120px] mx-auto px-[20px] sm:px-[24px] h-[64px] flex items-center">
          <div className="flex items-center gap-[16px]">
            <div
              className="w-[40px] h-[40px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <ShieldCheck size={24} strokeWidth={1.75} className="text-[#0B6E5B]" />
            </div>
            <span className="text-[18px] font-bold text-[#12302A] whitespace-nowrap">
              اوكسفام - OXFAM
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* 2) Hero Section */}
        <section
          aria-labelledby="hero-heading"
          className="relative overflow-hidden bg-gradient-to-b from-[#E6F3EE] via-[#F4F9F7] to-[#FFFFFF] border-b border-[#D9E7E1] pt-[64px] lg:pt-[96px] pb-[32px]"
        >
          {/* Lightweight CSS Geometric Dot Pattern */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(#0B6E5B_1px,transparent_1px)] [background-size:28px_28px] opacity-[0.07]"
          />

          <div className="relative max-w-[1120px] mx-auto px-[20px] sm:px-[24px]">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-[32px] items-start">
              {/* Hero Intro + 500 JOD Showcase */}
              <div className="flex flex-col items-center text-center lg:items-start lg:text-right gap-[24px]">
                <h1
                  id="hero-heading"
                  className="text-[clamp(28px,6vw,44px)] font-extrabold text-[#12302A] leading-[1.3]"
                >
                  منصة الاستعلام عن المنحة التكميلية للمنشآت
                </h1>

                <p className="text-[16px] font-normal text-[#4A6560] leading-[1.8]">
                  تحقق من أهلية منشأتك للحصول على المنحة التكميلية بإدخال الرقم الوطني للمنشأة المكوّن من 9 أرقام.
                </p>

                {/* Prominent Grant Value Card (full width on mobile matching lookup card) */}
                <div className="w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] text-center shadow-[0_12px_32px_-16px_rgba(11,110,91,0.14)]">
                  <div className="flex items-baseline justify-center gap-[8px]">
                    <span className="text-[40px] font-extrabold text-[#0B6E5B] tabular-nums leading-none">
                      500
                    </span>
                    <span className="text-[18px] font-bold text-[#12302A]">
                      دينار أردني
                    </span>
                  </div>
                  <p className="mt-[8px] text-[14px] font-medium text-[#4A6560]">
                    قيمة المنحة
                  </p>
                </div>
              </div>

              {/* Four Trust Badges + Elevated Lookup Card */}
              <div className="flex flex-col gap-[16px]">
                {/* Four Trust Badges in centered 2x2 grid */}
                <div className="grid grid-cols-2 gap-[12px] sm:gap-[16px]">
                  <div className="flex items-center justify-center gap-[8px] text-[15px] font-medium text-[#12302A] text-center">
                    <Lock size={18} strokeWidth={1.75} className="text-[#0B6E5B] shrink-0" />
                    <span>تواصل سري وآمن</span>
                  </div>
                  <div className="flex items-center justify-center gap-[8px] text-[15px] font-medium text-[#12302A] text-center">
                    <Zap size={18} strokeWidth={1.75} className="text-[#0B6E5B] shrink-0" />
                    <span>نتيجة فورية</span>
                  </div>
                  <div className="flex items-center justify-center gap-[8px] text-[15px] font-medium text-[#12302A] text-center">
                    <UserCheck size={18} strokeWidth={1.75} className="text-[#0B6E5B] shrink-0" />
                    <span>بدون تسجيل دخول</span>
                  </div>
                  <div className="flex items-center justify-center gap-[8px] text-[15px] font-medium text-[#12302A] text-center">
                    <Send size={18} strokeWidth={1.75} className="text-[#0B6E5B] shrink-0" />
                    <span>اطلب منحتك الآن</span>
                  </div>
                </div>

                <div
                  id="lookup-card"
                  ref={lookupCardRef}
                  className="w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] shadow-[0_16px_40px_-16px_rgba(11,110,91,0.14)] text-center lg:text-right"
                >
                  <form onSubmit={handleLookupSubmit} noValidate>
                    <label
                      htmlFor="national-id-input"
                      className="block text-[18px] font-bold text-[#12302A] leading-[1.6] mb-[16px]"
                    >
                      أدخل الرقم الوطني للمنشأة
                    </label>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-[16px]">
                      <div className="relative flex-1">
                        <input
                          ref={lookupInputRef}
                          id="national-id-input"
                          name="nationalId"
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          maxLength={18}
                          value={nationalIdInput}
                          onChange={(e) => {
                            setNationalIdInput(e.target.value);
                            if (lookupError) setLookupError(null);
                            if (notEligibleMessage) setNotEligibleMessage(null);
                          }}
                          placeholder="مثال: 101025195"
                          className="w-full h-[52px] px-[16px] rounded-[14px] border border-[#D9E7E1] bg-[#FFFFFF] text-[#12302A] text-[16px] font-normal text-right tabular-nums placeholder:text-[#4A6560]/60 focus:outline-none focus:border-[#0B6E5B] focus:ring-2 focus:ring-[#0B6E5B]/15 transition-colors"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={lookupLoading}
                        className={PRIMARY_BUTTON_CLASS}
                      >
                        <Search size={18} strokeWidth={1.75} />
                        <span>{lookupLoading ? 'جاري الاستعلام...' : 'استعلام'}</span>
                      </button>
                    </div>
                  </form>

                  {lookupError && (
                    <div
                      role="alert"
                      className="mt-[16px] flex items-start gap-[8px] p-[16px] rounded-[14px] bg-[#FDF2F2] border border-[#F3C6C6] text-[#9B1C1C] text-[14px] font-medium text-right"
                    >
                      <AlertCircle size={18} strokeWidth={1.75} className="shrink-0 mt-[2px]" />
                      <span>{lookupError}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Result Area inside Hero (rendered only when a result exists so zero extra gap otherwise) */}
            {hasLookupOutput && (
              <div ref={resultSectionRef} className="mt-[24px] scroll-mt-[72px]">
                {notEligibleMessage && (
                  <div
                    role="status"
                    className="w-full rounded-[14px] bg-[#FDECEC] border border-[#F3B8B8] p-[16px] flex items-start gap-[10px] text-[#111111] text-[16px] font-bold leading-[1.6] text-right"
                  >
                    <XCircle
                      size={18}
                      strokeWidth={2}
                      className="text-[#C62828] shrink-0 mt-[4px]"
                    />
                    <span>{notEligibleMessage}</span>
                  </div>
                )}

                {establishment && (
                  <div
                    aria-label="نتيجة الاستعلام وطلب المنحة"
                    className="w-full space-y-[12px] text-right"
                  >
                    {/* أ) Independent Green Eligibility Box */}
                    <div
                      ref={eligibilityBoxRef}
                      role="status"
                      className="scroll-mt-[72px] w-full rounded-[14px] bg-[#E8F5EF] border border-[#BFE3D3] p-[16px]"
                    >
                      <div className="flex items-start gap-[10px] text-[#0B3D33]">
                        <CheckCircle2
                          size={18}
                          strokeWidth={2}
                          className="text-[#0B6E5B] shrink-0 mt-[3px]"
                        />
                        <p className="text-[15px] font-bold leading-[1.6]">
                          المنشأة مؤهلة للحصول على المنحة التكميلية بقيمة 500 دينار أردني وسيتم استلامها من أي فرع صرافة.
                        </p>
                      </div>
                    </div>

                    {/* ب) Independent White Card: Establishment Details + Full-width Button / Phone Flow */}
                    <div className="w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[14px] p-[16px] space-y-[12px] shadow-[0_12px_32px_-16px_rgba(11,110,91,0.12)]">
                      <div>
                        <h2 className="text-[16px] font-bold text-[#12302A] mb-[4px]">
                          بيانات المنشأة
                        </h2>
                        <dl className="divide-y divide-[#D9E7E1]">
                          <div className="py-[8px] space-y-[2px]">
                            <dt className="text-[13px] font-medium text-[#4A6560]">اسم المنشأة</dt>
                            <dd className="text-[15px] font-bold text-[#12302A] leading-[1.45]">
                              {establishment.name}
                            </dd>
                          </div>
                          <div className="py-[8px] space-y-[2px]">
                            <dt className="text-[13px] font-medium text-[#4A6560]">
                              العنوان التجاري
                            </dt>
                            <dd className="text-[15px] font-bold text-[#12302A] leading-[1.45]">
                              {establishment.commercialAddress}
                            </dd>
                          </div>
                          <div className="py-[8px] space-y-[2px]">
                            <dt className="text-[13px] font-medium text-[#4A6560]">المنطقة</dt>
                            <dd className="text-[15px] font-bold text-[#12302A] leading-[1.45]">
                              {establishment.region}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      {!showGrantForm && (
                        <div>
                          <button
                            type="button"
                            onClick={() => {
                              setShowGrantForm(true);
                              setGrantError(null);
                              setGrantSuccess(null);
                            }}
                            className={COMPACT_PRIMARY_BUTTON_CLASS}
                          >
                            <Send size={17} strokeWidth={1.75} />
                            <span>الحصول على المنحة</span>
                          </button>
                        </div>
                      )}

                    {showGrantForm && (
                      <form
                        ref={grantFormRef}
                        onSubmit={handleGrantRequestSubmit}
                        noValidate
                        className="scroll-mt-[72px] bg-[#F4F9F7] border border-[#D9E7E1] rounded-[14px] p-[16px] space-y-[12px]"
                      >
                        <div className="flex items-center gap-[8px]">
                          <Phone size={18} strokeWidth={1.75} className="text-[#0B6E5B] shrink-0" />
                          <h3 className="text-[16px] font-bold text-[#12302A]">
                            رقم الهاتف للتواصل
                          </h3>
                        </div>

                        <p className="text-[14px] font-normal text-[#12302A] leading-[1.6]">
                          الرقم المسجل لدينا:{' '}
                          {establishment.phone ? (
                            <span
                              dir="ltr"
                              className="inline-block font-bold text-[#12302A] tabular-nums"
                            >
                              {establishment.phone}
                            </span>
                          ) : (
                            <span className="font-bold text-[#4A6560]">غير متوفر</span>
                          )}
                        </p>

                        <fieldset className="space-y-[8px]">
                          <legend className="sr-only">اختيار رقم الهاتف للتواصل</legend>

                          <label
                            className={`flex items-center gap-[12px] p-[12px] rounded-[12px] border transition-colors ${
                              establishment.phone
                                ? phoneOption === 'registered'
                                  ? 'bg-[#FFFFFF] border-[#0B6E5B]'
                                  : 'bg-[#FFFFFF] border-[#D9E7E1] hover:border-[#0B6E5B] cursor-pointer'
                                : 'bg-[#FFFFFF] border-[#D9E7E1] opacity-60 cursor-not-allowed'
                            }`}
                          >
                            <input
                              type="radio"
                              name="phoneOption"
                              value="registered"
                              checked={phoneOption === 'registered'}
                              disabled={!establishment.phone}
                              onChange={() => {
                                setPhoneOption('registered');
                                setGrantError(null);
                              }}
                              className="w-[16px] h-[16px] accent-[#0B6E5B]"
                            />
                            <span className="text-[14px] font-bold text-[#12302A]">
                              اعتماد هذا الرقم
                            </span>
                          </label>

                          <label
                            className={`flex items-center gap-[12px] p-[12px] rounded-[12px] border cursor-pointer transition-colors ${
                              phoneOption === 'alternative'
                                ? 'bg-[#FFFFFF] border-[#0B6E5B]'
                                : 'bg-[#FFFFFF] border-[#D9E7E1] hover:border-[#0B6E5B]'
                            }`}
                          >
                            <input
                              type="radio"
                              name="phoneOption"
                              value="alternative"
                              checked={phoneOption === 'alternative'}
                              onChange={() => {
                                setPhoneOption('alternative');
                                setGrantError(null);
                              }}
                              className="w-[16px] h-[16px] accent-[#0B6E5B]"
                            />
                            <span className="text-[14px] font-bold text-[#12302A]">
                              إدخال رقم هاتف بديل
                            </span>
                          </label>
                        </fieldset>

                        {phoneOption === 'alternative' && (
                          <div className="space-y-[6px]">
                            <label
                              htmlFor="alternative-phone-input"
                              className="block text-[13px] font-bold text-[#12302A]"
                            >
                              رقم الهاتف البديل
                            </label>
                            <input
                              id="alternative-phone-input"
                              name="alternativePhone"
                              type="tel"
                              inputMode="tel"
                              dir="ltr"
                              maxLength={20}
                              value={alternativePhoneInput}
                              onChange={(e) => {
                                setAlternativePhoneInput(e.target.value);
                                if (grantError) setGrantError(null);
                              }}
                              placeholder="0791234567"
                              className="w-full sm:max-w-sm h-[48px] px-[14px] rounded-[12px] border border-[#D9E7E1] bg-[#FFFFFF] text-[#12302A] text-[15px] font-normal text-right tabular-nums placeholder:text-[#4A6560]/60 focus:outline-none focus:border-[#0B6E5B] focus:ring-2 focus:ring-[#0B6E5B]/15 transition-colors"
                            />
                            <p className="text-[13px] font-normal text-[#4A6560]">
                              رقم أردني يبدأ بـ 07 (10 أرقام) أو بصيغة +9627XXXXXXXX.
                            </p>
                          </div>
                        )}

                        {grantError && (
                          <div
                            role="alert"
                            className="flex items-start gap-[8px] p-[12px] rounded-[12px] bg-[#FDF2F2] border border-[#F3C6C6] text-[#9B1C1C] text-[13px] font-medium"
                          >
                            <AlertCircle size={16} strokeWidth={1.75} className="shrink-0 mt-[2px]" />
                            <span>{grantError}</span>
                          </div>
                        )}

                        {grantSuccess && (
                          <div
                            ref={grantSuccessRef}
                            role="status"
                            className="scroll-mt-[72px] flex items-start gap-[10px] p-[14px] rounded-[12px] bg-[#E8F5EF] border border-[#BFE3D3] text-[#0B3D33] text-[14px] font-bold leading-[1.6]"
                          >
                            <CheckCircle2
                              size={18}
                              strokeWidth={2}
                              className="text-[#0B6E5B] shrink-0 mt-[2px]"
                            />
                            <span>{grantSuccess}</span>
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={grantLoading}
                          className={COMPACT_PRIMARY_BUTTON_CLASS}
                        >
                          <Send size={17} strokeWidth={1.75} />
                          <span>{grantLoading ? 'جاري إرسال الطلب...' : 'استمرار وطلب المنحة'}</span>
                        </button>
                      </form>
                    )}
                    </div>

                    {/* ج) Independent Amber Capital Warning Box below the White Card (only when capital > 1000) */}
                    {showCapitalWarning && (
                      <div
                        role="note"
                        className="w-full rounded-[14px] bg-[#FFF4D6] border border-[#F0D58A] p-[16px] flex items-start gap-[10px] text-[#7A4B00] text-[14px] font-bold leading-[1.55]"
                      >
                        <AlertTriangle size={16} strokeWidth={2} className="shrink-0 mt-[3px]" />
                        <span>ملاحظة: يلزم تعديل قيمة رأس مال المنشأة لتحقيق شرط المنحة</span>
                      </div>
                    )}

                    {/* Preserved Legacy Upload Form (hidden while SHOW_LEGACY_UPLOAD is false) */}
                    {SHOW_LEGACY_UPLOAD && (
                      <form
                        onSubmit={handleUploadSubmit}
                        noValidate
                        className="space-y-[24px] pt-[16px] border-t border-[#D9E7E1]"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-[16px] items-start">
                          <div className="space-y-[8px]">
                            <div>
                              <label
                                htmlFor="registry-file-input"
                                className="block text-[18px] font-bold text-[#12302A]"
                              >
                                تحميل صورة السجل التجاري
                              </label>
                              <p className="text-[14px] font-normal text-[#4A6560] mt-[8px]">
                                الصيغ المسموحة: PDF أو JPG أو PNG بحد أقصى 5 ميجابايت.
                              </p>
                            </div>

                            <label
                              htmlFor="registry-file-input"
                              className="w-full min-h-[52px] px-[16px] py-[16px] rounded-[14px] border border-dashed border-[#D9E7E1] bg-[#FFFFFF] hover:border-[#0B6E5B] flex items-center justify-between gap-[16px] cursor-pointer transition-colors"
                            >
                              <div className="flex items-center gap-[16px] min-w-0">
                                {selectedFile ? (
                                  <FileCheck2 size={20} strokeWidth={1.75} className="text-[#0B6E5B] shrink-0" />
                                ) : (
                                  <FileUp size={20} strokeWidth={1.75} className="text-[#0B6E5B] shrink-0" />
                                )}
                                <span className="text-[14px] font-medium text-[#12302A] truncate">
                                  {selectedFile
                                    ? `${selectedFile.name} (${formatBytes(selectedFile.size)})`
                                    : 'اضغط لاختيار ملف السجل التجاري'}
                                </span>
                              </div>
                              <span className="text-[14px] font-bold text-[#0B6E5B] whitespace-nowrap shrink-0">
                                تصفح الملفات
                              </span>
                              <input
                                ref={fileInputRef}
                                id="registry-file-input"
                                type="file"
                                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                onChange={handleFileSelection}
                                className="sr-only"
                              />
                            </label>
                          </div>

                          <div className="space-y-[8px]">
                            <div>
                              <label
                                htmlFor="contact-phone-input"
                                className="block text-[18px] font-bold text-[#12302A]"
                              >
                                رقم هاتف للتواصل (اختياري)
                              </label>
                              <p className="text-[14px] font-normal text-[#4A6560] mt-[8px]">
                                رقم أردني يبدأ بـ 07 (10 أرقام) أو بصيغة +9627XXXXXXXX.
                              </p>
                            </div>

                            <input
                              id="contact-phone-input"
                              name="contactPhone"
                              type="tel"
                              inputMode="tel"
                              dir="ltr"
                              maxLength={20}
                              value={contactPhoneInput}
                              onChange={(e) => {
                                setContactPhoneInput(e.target.value);
                                if (uploadError) setUploadError(null);
                              }}
                              placeholder="0791234567"
                              className="w-full h-[52px] px-[16px] rounded-[14px] border border-[#D9E7E1] bg-[#FFFFFF] text-[#12302A] text-[16px] font-normal text-right tabular-nums placeholder:text-[#4A6560]/60 focus:outline-none focus:border-[#0B6E5B] focus:ring-2 focus:ring-[#0B6E5B]/15 transition-colors"
                            />
                          </div>
                        </div>

                        <div className="flex justify-start">
                          <button
                            type="submit"
                            disabled={uploadLoading || !selectedFile}
                            className={PRIMARY_BUTTON_CLASS}
                          >
                            <FileUp size={18} strokeWidth={1.75} />
                            <span>{uploadLoading ? 'جاري الرفع...' : 'إرسال السجل التجاري'}</span>
                          </button>
                        </div>

                        {uploadError && (
                          <div
                            role="alert"
                            className="flex items-start gap-[8px] p-[16px] rounded-[14px] bg-[#FDF2F2] border border-[#F3C6C6] text-[#9B1C1C] text-[14px] font-medium"
                          >
                            <AlertCircle size={18} strokeWidth={1.75} className="shrink-0 mt-[2px]" />
                            <span>{uploadError}</span>
                          </div>
                        )}

                        {uploadSuccess && (
                          <div
                            role="status"
                            className="flex items-start gap-[16px] p-[16px] rounded-[14px] bg-[#E6F3EE] border border-[#D9E7E1] text-[#0B6E5B] text-[16px] font-bold leading-[1.8]"
                          >
                            <CheckCircle2 size={20} strokeWidth={1.75} className="shrink-0 mt-[4px]" />
                            <span>{uploadSuccess}</span>
                          </div>
                        )}
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* 3) Steps Timeline Section - First Section After Lookup (#FFFFFF) */}
        <section
          aria-labelledby="steps-heading"
          className="bg-[#FFFFFF] pt-[32px] pb-[64px] lg:pb-[96px]"
        >
          <RevealBlock className="max-w-[1120px] mx-auto px-[20px] sm:px-[24px]">
            <div className="text-center mb-[32px]">
              <div
                className="w-[48px] h-[3px] bg-[#C9A24B] rounded-full mx-auto mb-[16px]"
                aria-hidden="true"
              />
              <h2
                id="steps-heading"
                className="text-[clamp(24px,4.5vw,32px)] font-bold text-[#12302A] leading-[1.35]"
              >
                خطوات الحصول على المنحة
              </h2>
            </div>

            <ol className="grid grid-cols-1 md:grid-cols-4 gap-[16px] items-stretch">
              {[
                { num: '1', text: 'أدخل الرقم الوطني للمنشأة' },
                { num: '2', text: 'تأكد من أهلية منشأتك' },
                { num: '3', text: 'اضغط «الحصول على المنحة» واعتمد رقم هاتفك' },
                {
                  num: '4',
                  text: 'سنتواصل معك لإتمام الإجراءات واستلام المنحة من أقرب فرع صرافة',
                },
              ].map((step, index, arr) => (
                <li
                  key={step.num}
                  className="relative flex md:flex-col items-center gap-[16px]"
                >
                  {/* Vertical connector behind circles on mobile */}
                  {index > 0 && (
                    <div
                      aria-hidden="true"
                      className="md:hidden absolute right-[23px] top-[-8px] h-[calc(50%+8px)] w-[2px] bg-[#D9E7E1] z-0"
                    />
                  )}
                  {index < arr.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="md:hidden absolute right-[23px] top-[50%] bottom-[-8px] w-[2px] bg-[#D9E7E1] z-0"
                    />
                  )}

                  {/* Horizontal connector behind circles on desktop */}
                  {index > 0 && (
                    <div
                      aria-hidden="true"
                      className="hidden md:block absolute top-[23px] right-0 left-[50%] h-[2px] bg-[#D9E7E1] z-0"
                    />
                  )}
                  {index < arr.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="hidden md:block absolute top-[23px] right-[50%] left-[-16px] h-[2px] bg-[#D9E7E1] z-0"
                    />
                  )}

                  <div className="relative z-10 w-[48px] h-[48px] rounded-full bg-[#FFFFFF] border-2 border-[#0B6E5B] text-[#0B6E5B] font-bold text-[18px] tabular-nums flex items-center justify-center shrink-0">
                    {step.num}
                  </div>

                  <div className="flex-1 w-full h-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] flex items-center text-right hover:border-[#0B6E5B] transition-colors">
                    <p className="text-[16px] font-bold text-[#12302A] leading-[1.8] w-full">
                      {step.text}
                    </p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-[32px] text-center">
              <button
                type="button"
                onClick={scrollToLookup}
                className={PRIMARY_BUTTON_CLASS}
              >
                <ArrowUp size={18} strokeWidth={1.75} />
                <span>ابدأ الاستعلام</span>
              </button>
            </div>
          </RevealBlock>
        </section>

        {/* 4) Eligibility Conditions Section (#F4F9F7) */}
        <section
          aria-labelledby="eligibility-conditions-heading"
          className="bg-[#F4F9F7] border-y border-[#D9E7E1] py-[64px] lg:py-[96px]"
        >
          <RevealBlock className="max-w-[1120px] mx-auto px-[20px] sm:px-[24px]">
            <div className="text-center mb-[32px]">
              <div
                className="w-[48px] h-[3px] bg-[#C9A24B] rounded-full mx-auto mb-[16px]"
                aria-hidden="true"
              />
              <h2
                id="eligibility-conditions-heading"
                className="text-[clamp(24px,4.5vw,32px)] font-bold text-[#12302A] leading-[1.35]"
              >
                شروط الأهلية
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-[16px] items-stretch">
              <div className="h-full w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] flex flex-col items-center justify-center text-center gap-[16px] hover:border-[#0B6E5B] transition-colors">
                <div
                  className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <Building2 size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
                </div>
                <h3 className="text-[18px] font-bold text-[#12302A] leading-[1.6]">
                  مؤسسة فردية مسجلة
                </h3>
              </div>

              <div className="h-full w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] flex flex-col items-center justify-center text-center gap-[16px] hover:border-[#0B6E5B] transition-colors">
                <div
                  className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <BadgeCheck size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
                </div>
                <h3 className="text-[18px] font-bold text-[#12302A] leading-[1.6] tabular-nums">
                  رأس المال لا يزيد عن 1000 دينار
                </h3>
              </div>

              <div className="h-full w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] flex flex-col items-center justify-center text-center gap-[16px] hover:border-[#0B6E5B] transition-colors">
                <div
                  className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <FileText size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
                </div>
                <h3 className="text-[18px] font-bold text-[#12302A] leading-[1.6] tabular-nums">
                  حاصلة على رخصة مهن لعام 2026
                </h3>
              </div>
            </div>
          </RevealBlock>
        </section>

        {/* 5) Grant Conditions & Regulations Full Section (#FFFFFF) */}
        <section
          aria-labelledby="grant-rules-heading"
          className="bg-[#FFFFFF] py-[64px] lg:py-[96px]"
        >
          <RevealBlock className="max-w-[1120px] mx-auto px-[20px] sm:px-[24px]">
            <div className="text-center mb-[32px]">
              <div
                className="w-[48px] h-[3px] bg-[#C9A24B] rounded-full mx-auto mb-[16px]"
                aria-hidden="true"
              />
              <h2
                id="grant-rules-heading"
                className="text-[clamp(24px,4.5vw,32px)] font-bold text-[#12302A] leading-[1.35]"
              >
                شروط وضوابط الاستفادة من المنحة
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-[16px] items-stretch">
              <div className="h-full w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] flex flex-col items-center text-center gap-[16px] hover:border-[#0B6E5B] transition-colors">
                <div
                  className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <FileCheck2 size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
                </div>
                <p className="text-[16px] font-normal text-[#12302A] leading-[1.8] tabular-nums">
                  المنحة مخصصة للمؤسسات المسجلة التي رأس مالها 1000 دينار والحاصلة على رخصة مهن 2026.
                </p>
              </div>

              <div className="h-full w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] flex flex-col items-center text-center gap-[16px] hover:border-[#0B6E5B] transition-colors">
                <div
                  className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <Building2 size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
                </div>
                <p className="text-[16px] font-normal text-[#12302A] leading-[1.8]">
                  يمكنك تعديل رأس المال من خلال مديرية الصناعة والتجارة المصدرة للسجل (مديرية السجل التجاري - محافظة المفرق).
                </p>
              </div>

              <div className="h-full w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] flex flex-col items-center text-center gap-[16px] hover:border-[#0B6E5B] transition-colors">
                <div
                  className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <CheckCircle2 size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
                </div>
                <p className="text-[16px] font-normal text-[#12302A] leading-[1.8] tabular-nums">
                  إذا كان رأس المال في السجل التجاري 1000 دينار، اضغط «الحصول على المنحة» وسيتم التحقق من صحة البيانات والتواصل مع مالك المؤسسة لإتمام إجراءات صرف المنحة المالية.
                </p>
              </div>
            </div>
          </RevealBlock>
        </section>

        {/* 6) Grant Value & Delivery Method Section (#F4F9F7, standalone with 64px top/bottom) */}
        <section
          aria-labelledby="grant-value-heading"
          className="bg-[#F4F9F7] border-y border-[#D9E7E1] py-[64px]"
        >
          <RevealBlock className="max-w-[1120px] mx-auto px-[20px] sm:px-[24px]">
            <div className="w-full bg-[#FFFFFF] border border-[#D9E7E1] rounded-[16px] p-[24px] space-y-[16px] text-right shadow-[0_12px_32px_-16px_rgba(11,110,91,0.08)]">
              <div className="flex items-center gap-[16px]">
                <div
                  className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <Wallet size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
                </div>
                <h2
                  id="grant-value-heading"
                  className="text-[clamp(20px,4vw,26px)] font-bold text-[#12302A] leading-[1.35]"
                >
                  قيمة المنحة وطريقة الاستلام
                </h2>
              </div>

              <p className="text-[16px] font-normal text-[#12302A] leading-[1.8] tabular-nums">
                منحة تكميلية بقيمة 500 دينار أردني للمؤسسات المؤهلة، تُستلم من أقرب فرع صرافة لك.
              </p>
            </div>
          </RevealBlock>
        </section>

        {/* 7) Capital > 1000 Notice Section (#FFFFFF) */}
        <section
          aria-labelledby="capital-notice-heading"
          className="bg-[#FFFFFF] py-[64px] lg:py-[96px]"
        >
          <RevealBlock className="max-w-[1120px] mx-auto px-[20px] sm:px-[24px]">
            <div className="text-center mb-[32px]">
              <div
                className="w-[48px] h-[3px] bg-[#C9A24B] rounded-full mx-auto mb-[16px]"
                aria-hidden="true"
              />
              <h2
                id="capital-notice-heading"
                className="text-[clamp(24px,4.5vw,32px)] font-bold text-[#12302A] leading-[1.35] tabular-nums"
              >
                هل رأس مال منشأتك أعلى من 1000 دينار؟
              </h2>
            </div>

            <div className="w-full bg-[#FEF9EC] border border-[#EED9A4] rounded-[16px] p-[24px] flex items-start gap-[16px] text-right">
              <div
                className="w-[56px] h-[56px] rounded-full bg-[#E6F3EE] flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                <AlertTriangle size={28} strokeWidth={1.75} className="text-[#0B6E5B]" />
              </div>
              <p className="text-[16px] font-normal text-[#12302A] leading-[1.8] flex-1">
                يمكنك تعديل رأس المال الخاص بالمنشأة من خلال مديرية الصناعة والتجارة المصدرة للسجل (مديرية السجل التجاري - محافظة المفرق).
              </p>
            </div>
          </RevealBlock>
        </section>
      </main>

      {/* 8) Simple Footer */}
      <footer className="bg-[#F4F9F7] border-t border-[#D9E7E1] py-[24px] px-[20px] sm:px-[24px]">
        <div className="max-w-[1120px] mx-auto text-center text-[14px] font-normal text-[#12302A]">
          منصة الاستعلام عن المنحة التكميلية للمنشآت
        </div>
      </footer>
    </div>
  );
}
