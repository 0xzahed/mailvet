import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'verimail — check an email without sending mail',
  description:
    'Syntax, MX, disposable domains, role accounts and typos — DNS only, no SMTP. likely_valid never means the mailbox exists.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
