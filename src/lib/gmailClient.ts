function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface ContactEmailInput {
  accessToken: string;
  recipientEmail: string;
  senderName: string;
  senderEmail: string;
  subject: string;
  message: string;
}

export async function sendContactNotificationViaGmail(
  input: ContactEmailInput,
): Promise<void> {
  const cleanRecipient = input.recipientEmail.trim();
  const cleanName = input.senderName.trim();
  const cleanSenderEmail = input.senderEmail.trim();
  const cleanSubject = input.subject.trim();
  const cleanMessage = input.message.trim();

  const formattedBody = [
    'New Reader Inquiry — Trend Khabar',
    '==================================',
    '',
    `Sender Name: ${cleanName}`,
    `Sender Email: ${cleanSenderEmail}`,
    `Subject: ${cleanSubject}`,
    '',
    'Message:',
    cleanMessage,
    '',
    '----------------------------------',
    'Delivered via Trend Khabar Contact Desk',
  ].join('\r\n');

  const rawMime = [
    `To: ${cleanRecipient}`,
    `Reply-To: ${cleanSenderEmail}`,
    `Subject: [Reader Inquiry] ${cleanSubject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    formattedBody,
  ].join('\r\n');

  const res = await fetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        raw: encodeBase64UrlUtf8(rawMime),
      }),
    },
  );

  if (res.status === 401) {
    throw new Error('UNAUTHORIZED_GMAIL');
  }
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(
      errJson?.error?.message || 'Unable to send notification email via Gmail.',
    );
  }
}
