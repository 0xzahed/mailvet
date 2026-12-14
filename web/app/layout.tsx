import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'mailvet — check an email without sending mail',
  description:
    'Syntax, MX, disposable domains, role accounts and typos — DNS only, no SMTP. likely_valid never means the mailbox exists.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      {/* Browser extensions (e.g. ColorZilla's cz-shortcut-listen) add
          attributes to <body> before React hydrates; ignore those here only. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
