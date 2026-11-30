import nodemailer from 'nodemailer';
import { getRequiredEnv, getStorageBucketName, getSupabaseAdmin } from './config.ts';
import { decryptBuffer } from './crypto.ts';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

type MailTransporter = ReturnType<typeof nodemailer.createTransport>;

let cachedTransporter: MailTransporter | null = null;
let cachedTransporterKey: string | null = null;

function getTransporter() {
  const host = getRequiredEnv('SMTP_HOST');
  const port = Number(getRequiredEnv('SMTP_PORT'));
  const user = getRequiredEnv('SMTP_USER');
  const pass = getRequiredEnv('SMTP_PASS');

  if (!Number.isFinite(port) || port <= 0) {
    throw new Error('Invalid SMTP_PORT');
  }

  const isServerless = Boolean(process.env.VERCEL);
  const key = `${host}:${port}:${user}:${pass}:${isServerless ? 'sl' : 'pool'}`;
  if (cachedTransporter && cachedTransporterKey === key) {
    return cachedTransporter;
  }

  if (cachedTransporter) {
    cachedTransporter.close();
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    pool: !isServerless,
    ...(isServerless
      ? {}
      : {
          maxConnections: 3,
          maxMessages: 50,
        }),
    connectionTimeout: isServerless ? 5_000 : 10_000,
    greetingTimeout: isServerless ? 5_000 : 10_000,
    socketTimeout: isServerless ? 8_000 : 15_000,
    auth: {
      user,
      pass,
    },
    tls: {
      rejectUnauthorized: true,
    },
  });
  cachedTransporterKey = key;
  return cachedTransporter;
}

export interface SubmissionEmailParams {
  submissionId: string;
  establishmentName: string;
  nationalId: string;
  region: string;
  capital: string;
  contactPhone: string | null;
  uploadedAtIso: string;
  filePath: string;
  filename: string;
  mimeType: string;
  plainFileBuffer: Buffer;
}

async function sendGrantEmailNow(params: {
  establishmentName: string;
  nationalId: string;
  region: string;
  capital: string;
  contactPhone: string | null;
  uploadedAtIso: string;
  filename: string;
  mimeType: string;
  fileBuffer: Buffer;
}) {
  const adminEmail = getRequiredEnv('ADMIN_EMAIL');
  const smtpUser = getRequiredEnv('SMTP_USER');
  const transporter = getTransporter();

  const formattedTime = new Date(params.uploadedAtIso).toLocaleString('ar-JO', {
    timeZone: 'Asia/Amman',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const subject = `طلب منحة جديد - ${params.establishmentName}`;

  const contactPhoneDisplay = params.contactPhone || 'غير مدخل';

  const textBody = [
    'تم استلام طلب منحة تكميلية جديد عبر المنصة:',
    '',
    `اسم المنشأة: ${params.establishmentName}`,
    `الرقم الوطني للمنشأة: ${params.nationalId}`,
    `المنطقة: ${params.region}`,
    `رأس المال المسجل في قاعدة البيانات: ${params.capital} دينار أردني`,
    `رقم هاتف للتواصل: ${contactPhoneDisplay}`,
    `وقت الرفع (عمّان): ${formattedTime}`,
    `وقت الرفع (UTC): ${params.uploadedAtIso}`,
  ].join('\n');

  const htmlBody = `
    <div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; line-height: 1.8; color: #13201c;">
      <h2 style="color: #0b6e5b; margin-bottom: 12px;">طلب منحة جديد</h2>
      <table style="border-collapse: collapse; width: 100%; max-width: 600px;">
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">اسم المنشأة</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.establishmentName)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">الرقم الوطني للمنشأة</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.nationalId)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">المنطقة</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.region)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">رأس المال في قاعدة البيانات</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.capital)} دينار أردني</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">رقم هاتف للتواصل</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(contactPhoneDisplay)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">وقت الرفع</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(formattedTime)} (${escapeHtml(params.uploadedAtIso)})</td>
        </tr>
      </table>
    </div>
  `;

  await transporter.sendMail({
    from: smtpUser,
    to: adminEmail,
    subject,
    text: textBody,
    html: htmlBody,
    attachments: [
      {
        filename: params.filename,
        content: params.fileBuffer,
        contentType: params.mimeType,
      },
    ],
  });
}

export async function deliverSubmissionEmailWithRetry(
  params: SubmissionEmailParams,
): Promise<void> {
  const supabase = getSupabaseAdmin();

  try {
    await sendGrantEmailNow({
      establishmentName: params.establishmentName,
      nationalId: params.nationalId,
      region: params.region,
      capital: params.capital,
      contactPhone: params.contactPhone,
      uploadedAtIso: params.uploadedAtIso,
      filename: params.filename,
      mimeType: params.mimeType,
      fileBuffer: params.plainFileBuffer,
    });

    await supabase
      .from('submissions')
      .update({
        email_failed: false,
        email_sent_at: new Date().toISOString(),
        email_error: null,
      })
      .eq('id', params.submissionId);
  } catch (err) {
    const safeReason = err instanceof Error ? err.name : 'SMTP_SEND_ERROR';
    console.error('[mailer] Initial email delivery failed for submission:', params.submissionId);

    await supabase
      .from('submissions')
      .update({
        email_failed: true,
        email_error: safeReason,
      })
      .eq('id', params.submissionId);

    const runRetry = async () => {
      try {
        const { data: blobData, error: dlError } = await supabase.storage
          .from(getStorageBucketName())
          .download(params.filePath);

        if (dlError || !blobData) {
          throw new Error('STORAGE_DOWNLOAD_FAILED');
        }

        const encryptedBytes = Buffer.from(await blobData.arrayBuffer());
        const decryptedBytes = decryptBuffer(encryptedBytes);

        await sendGrantEmailNow({
          establishmentName: params.establishmentName,
          nationalId: params.nationalId,
          region: params.region,
          capital: params.capital,
          contactPhone: params.contactPhone,
          uploadedAtIso: params.uploadedAtIso,
          filename: params.filename,
          mimeType: params.mimeType,
          fileBuffer: decryptedBytes,
        });

        await supabase
          .from('submissions')
          .update({
            email_failed: false,
            email_retry_attempted: true,
            email_sent_at: new Date().toISOString(),
            email_error: null,
          })
          .eq('id', params.submissionId);
      } catch (retryErr) {
        const retryReason =
          retryErr instanceof Error ? retryErr.name : 'SMTP_RETRY_ERROR';
        console.error('[mailer] Retry email delivery failed for submission:', params.submissionId);

        await supabase
          .from('submissions')
          .update({
            email_failed: true,
            email_retry_attempted: true,
            email_error: retryReason,
          })
          .eq('id', params.submissionId);
      }
    };

    if (process.env.VERCEL) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await runRetry();
      return;
    }

    // Retry once after 1 minute by fetching & decrypting the stored document from private Storage
    const timer = setTimeout(() => {
      void runRetry();
    }, 60_000);

    timer.unref();
  }
}

export interface GrantRequestEmailParams {
  submissionId: string;
  establishmentName: string;
  nationalId: string;
  region: string;
  capital: string;
  contactPhone: string;
  phoneSource: 'registered' | 'alternative';
  requestedAtIso: string;
}

async function sendGrantRequestEmailNow(params: {
  establishmentName: string;
  nationalId: string;
  region: string;
  capital: string;
  contactPhone: string;
  phoneSource: 'registered' | 'alternative';
  requestedAtIso: string;
}) {
  const adminEmail = getRequiredEnv('ADMIN_EMAIL');
  const smtpUser = getRequiredEnv('SMTP_USER');
  const transporter = getTransporter();

  const formattedTime = new Date(params.requestedAtIso).toLocaleString('ar-JO', {
    timeZone: 'Asia/Amman',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const phoneSourceLabel = params.phoneSource === 'registered' ? 'المسجل' : 'بديل';
  const subject = `طلب منحة جديد - ${params.establishmentName}`;

  const textBody = [
    'تم استلام طلب منحة تكميلية جديد عبر المنصة:',
    '',
    `اسم المنشأة: ${params.establishmentName}`,
    `الرقم الوطني للمنشأة: ${params.nationalId}`,
    `المنطقة: ${params.region}`,
    `رأس المال المسجل في قاعدة البيانات: ${params.capital} دينار أردني`,
    `رقم هاتف التواصل: ${params.contactPhone} (${phoneSourceLabel})`,
    `وقت الطلب (عمّان): ${formattedTime}`,
    `وقت الطلب (UTC): ${params.requestedAtIso}`,
  ].join('\n');

  const htmlBody = `
    <div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; line-height: 1.8; color: #13201c;">
      <h2 style="color: #0b6e5b; margin-bottom: 12px;">طلب منحة جديد</h2>
      <table style="border-collapse: collapse; width: 100%; max-width: 600px;">
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">اسم المنشأة</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.establishmentName)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">الرقم الوطني للمنشأة</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.nationalId)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">المنطقة</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.region)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">رأس المال في قاعدة البيانات</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.capital)} دينار أردني</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">رقم هاتف التواصل</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(params.contactPhone)} (${escapeHtml(phoneSourceLabel)})</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df; background: #f6f8f7; font-weight: bold;">وقت الطلب</td>
          <td style="padding: 8px 12px; border: 1px solid #d9e2df;">${escapeHtml(formattedTime)} (${escapeHtml(params.requestedAtIso)})</td>
        </tr>
      </table>
    </div>
  `;

  await transporter.sendMail({
    from: smtpUser,
    to: adminEmail,
    subject,
    text: textBody,
    html: htmlBody,
  });
}

export async function deliverGrantRequestEmailWithRetry(
  params: GrantRequestEmailParams,
): Promise<void> {
  const supabase = getSupabaseAdmin();

  try {
    await sendGrantRequestEmailNow({
      establishmentName: params.establishmentName,
      nationalId: params.nationalId,
      region: params.region,
      capital: params.capital,
      contactPhone: params.contactPhone,
      phoneSource: params.phoneSource,
      requestedAtIso: params.requestedAtIso,
    });

    await supabase
      .from('submissions')
      .update({
        email_failed: false,
        email_sent_at: new Date().toISOString(),
        email_error: null,
      })
      .eq('id', params.submissionId);
  } catch (err) {
    const safeReason = err instanceof Error ? err.name : 'SMTP_SEND_ERROR';
    console.error('[mailer] Initial grant request email failed for submission:', params.submissionId);

    await supabase
      .from('submissions')
      .update({
        email_failed: true,
        email_error: safeReason,
      })
      .eq('id', params.submissionId);

    const runRetry = async () => {
      try {
        await sendGrantRequestEmailNow({
          establishmentName: params.establishmentName,
          nationalId: params.nationalId,
          region: params.region,
          capital: params.capital,
          contactPhone: params.contactPhone,
          phoneSource: params.phoneSource,
          requestedAtIso: params.requestedAtIso,
        });

        await supabase
          .from('submissions')
          .update({
            email_failed: false,
            email_retry_attempted: true,
            email_sent_at: new Date().toISOString(),
            email_error: null,
          })
          .eq('id', params.submissionId);
      } catch (retryErr) {
        const retryReason =
          retryErr instanceof Error ? retryErr.name : 'SMTP_RETRY_ERROR';
        console.error('[mailer] Retry grant request email failed for submission:', params.submissionId);

        await supabase
          .from('submissions')
          .update({
            email_failed: true,
            email_retry_attempted: true,
            email_error: retryReason,
          })
          .eq('id', params.submissionId);
      }
    };

    if (process.env.VERCEL) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await runRetry();
      return;
    }

    const timer = setTimeout(() => {
      void runRetry();
    }, 60_000);

    timer.unref();
  }
}
