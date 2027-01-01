/** The invitation email: what the administrator typed, and a button with the personal link. */
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type Invitation = { name: string; email: string | null; account: string; token: string };

/** What is wrong with the message, or ''. The personal link must be in it, and no other invitation. */
export function inviteProblem(subject: string, text: string, link: string): string {
  if (!subject.trim() || subject.length > 200 || /[\r\n]/.test(subject))
    return 'Check the subject.';
  if (!text.trim() || text.length > 5000) return 'The message is empty or too long.';
  const links = text.match(/https?:\/\/\S*[?&]invite=\S*/g) || [];
  if (!links.length || links.some((l) => l !== link))
    return 'Keep the personal link in the message as it was, on its own or at the end of a line.';
  return '';
}

export function inviteHtml(text: string, link: string): string {
  const body = text
    .trim()
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 16px">${esc(p)
          .replaceAll(
            esc(link),
            `<a href="${esc(link)}" style="color:#d11200;word-break:break-all">${esc(link)}</a>`,
          )
          .replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
  return `<!doctype html><html><body style="margin:0;padding:24px 12px;background:#f5f5f7;font-family:Arial,Helvetica,sans-serif"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden"><div style="background:#FE1B04;color:#fff;padding:18px 24px;font-size:18px;font-weight:700">Campaign by Gershon.AI</div><div style="padding:24px;color:#25252b;font-size:15px;line-height:1.6">${body}</div></div></body></html>`;
}
