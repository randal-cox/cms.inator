/* cms.inator: the emails it sends, through Cloudflare's Email Service (a `send_email` binding): sign-in codes, and notices
   about drafts. Another service needs only the same functions: send({ to, code }), and, for notices,
   notice({ to, subject, text }). */
import { Refused } from './people.js';

/** @param {{ binding: { send: Function }, from: string, site: string }} o `from`: an address at a domain set up for sending. */
export function cloudflareMail({ binding, from, site }) {
  return {
    async send({ to, code }) {
      try {
        await binding.send({ to, from: { email: from, name: site }, subject: `Your code for ${site}`,
          text: `Your code for ${site} is ${code.slice(0, 4)} ${code.slice(4)}\n\nType it on the page where you asked for it, in the next 10 minutes.\n\nNobody from ${site} will ever ask you for this code. If you didn't ask for it, you can ignore this email.\n` });
      } catch (e) {
        console.error('cms.inator: a code couldn\'t be emailed:', e?.code ?? e?.name);   // the message may hold the address
        throw new Refused('The email couldn\'t be sent. Please try again in a few minutes.', 502);
      }
    },
    async notice({ to, subject, text }) { await binding.send({ to, from: { email: from, name: site }, subject, text }); }
  };
}
