declare module 'nodemailer' {
  interface TestAccount {
    user: string;
    pass: string;
    smtp: { host: string; port: number; secure: boolean };
  }

  interface SentMessageInfo {
    messageId: string;
  }

  interface Transporter {
    sendMail(options: { from?: string; to?: string; subject?: string; text?: string }): Promise<SentMessageInfo>;
  }

  interface Nodemailer {
    createTestAccount(): Promise<TestAccount>;
    createTransport(options: {
      host?: string;
      port?: number;
      secure?: boolean;
      auth?: { user: string; pass: string };
    }): Transporter;
    getTestMessageUrl(info: SentMessageInfo): string | false | undefined;
  }

  const nodemailer: Nodemailer;
  export default nodemailer;
}
