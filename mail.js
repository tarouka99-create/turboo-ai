/**
 * Minimal SMTP sender (no dependencies).
 *
 * Configure with:
 *   TURBOO_SMTP_HOST  e.g. smtp.gmail.com
 *   TURBOO_SMTP_PORT  465 (implicit TLS) or 587 (STARTTLS)
 *   TURBOO_SMTP_USER  the mailbox login
 *   TURBOO_SMTP_PASS  an app password
 *   TURBOO_SMTP_FROM  optional, defaults to USER
 *
 * When SMTP is not configured the server falls back to TURBOO_MAIL_DEV=1, which
 * logs the message and returns the code to the caller so the flow stays testable.
 */
import net from 'node:net';
import tls from 'node:tls';

export function mailConfig() {
  return {
    host: process.env.TURBOO_SMTP_HOST || '',
    port: Number(process.env.TURBOO_SMTP_PORT || 465),
    user: process.env.TURBOO_SMTP_USER || '',
    pass: process.env.TURBOO_SMTP_PASS || '',
    from: process.env.TURBOO_SMTP_FROM || process.env.TURBOO_SMTP_USER || '',
    implicitTls: String(process.env.TURBOO_SMTP_SECURE || '1') !== '0',
  };
}

export function mailReady() {
  const c = mailConfig();
  return Boolean(c.host && c.user && c.pass && c.from);
}

function readLine(socket) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\r\n');
      // a full reply ends with "250 " (digits then space), not "250-"
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), text: buf });
          return;
        }
      }
    };
    const onErr = (e) => { cleanup(); reject(e); };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onErr);
    };
    socket.on('data', onData);
    socket.on('error', onErr);
  });
}

async function command(socket, line, expect = 250) {
  if (line) socket.write(line + '\r\n');
  const reply = await readLine(socket);
  if (reply.code !== expect) {
    throw new Error('SMTP: ' + reply.text.trim().split('\r\n').pop());
  }
  return reply;
}

/** Send one plain-text message. Resolves when the server accepts it. */
export async function sendMail({ to, subject, text }) {
  const cfg = mailConfig();
  if (!mailReady()) throw new Error('smtp_not_configured');

  const connect = () => new Promise((resolve, reject) => {
    const socket = cfg.implicitTls
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host }, () => resolve(socket))
      : net.connect({ host: cfg.host, port: cfg.port }, () => resolve(socket));
    socket.setTimeout(20000, () => socket.destroy(new Error('SMTP timeout')));
    socket.on('error', reject);
  });

  let socket = await connect();
  try {
    await readLine(socket); // banner
    await command(socket, 'EHLO turbos.ai', 250);

    if (!cfg.implicitTls) {
      await command(socket, 'STARTTLS', 220);
      socket = await new Promise((resolve, reject) => {
        const secure = tls.connect({ socket, servername: cfg.host }, () => resolve(secure));
        secure.on('error', reject);
      });
      await command(socket, 'EHLO turbos.ai', 250);
    }

    await command(socket, 'AUTH LOGIN', 334);
    await command(socket, Buffer.from(cfg.user).toString('base64'), 334);
    await command(socket, Buffer.from(cfg.pass).toString('base64'), 235);

    await command(socket, 'MAIL FROM:<' + cfg.from + '>', 250);
    await command(socket, 'RCPT TO:<' + to + '>', 250);
    await command(socket, 'DATA', 354);

    const body = [
      'From: TuRbOoO AI <' + cfg.from + '>',
      'To: <' + to + '>',
      'Subject: =?UTF-8?B?' + Buffer.from(subject, 'utf8').toString('base64') + '?=',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(text, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
    ].join('\r\n');

    socket.write(body + '\r\n.\r\n');
    await readLine(socket);
    socket.write('QUIT\r\n');
    socket.end();
    return { ok: true };
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

/** The email a new account receives to prove the address. */
export function verificationMail(code, minutes) {
  return {
    subject: 'رمز تأكيد حسابك في TuRbOoO AI',
    text: [
      'أهلاً بك في TuRbOoO AI',
      '',
      'رمز تأكيد حسابك هو:',
      '',
      '    ' + code,
      '',
      'الرمز صالح لمدة ' + minutes + ' دقيقة، ولا يعمل بعد تغيير كلمة المرور.',
      '',
      'إن لم تكن أنت من طلب هذا، تجاهل الرسالة.',
    ].join('\n'),
  };
}

/** The email sent when someone forgot the password. */
export function resetMail(code, minutes) {
  return {
    subject: 'إعادة تعيين كلمة المرور — TuRbOoO AI',
    text: [
      'طلبت إعادة تعيين كلمة المرور في TuRbOoO AI.',
      '',
      'رمز إعادة التعيين هو:',
      '',
      '    ' + code,
      '',
      'الرمز صالح لمدة ' + minutes + ' دقيقة.',
      '',
      'إن لم تكن أنت من طلب ذلك، تجاهل الرسالة — حسابك آمن.',
    ].join('\n'),
  };
}
