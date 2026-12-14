export type Status = 'invalid' | 'risky' | 'unknown' | 'likely_valid';

export const STATUS_LABEL: Record<Status, string> = {
  invalid: 'invalid',
  risky: 'risky',
  unknown: 'unknown',
  likely_valid: 'likely valid',
};

export const REASON_LABEL: Record<string, string> = {
  invalid_syntax: 'bad syntax',
  no_mail_server: 'no mail server',
  null_mx: 'null MX',
  dns_error: 'DNS error',
  disposable: 'disposable',
  role_account: 'role account',
  possible_typo: 'typo?',
  new_domain: 'new domain',
};

export interface SyntaxCheck {
  valid: boolean;
  normalized: string | null;
  error?: string;
}

export interface MxCheck {
  found: boolean;
  implicit?: boolean;
  nullMx?: boolean;
  records?: Array<{ priority: number; exchange: string }>;
  error?: string;
}

export interface Checks {
  syntax: SyntaxCheck;
  mx?: MxCheck;
  disposable: boolean;
  role: boolean;
  freeProvider: boolean;
  provider?: string;
  spf?: boolean;
  dmarc?: boolean;
  registered?: string;
  domainAgeDays?: number;
}

export interface VerifyResult {
  email: string;
  normalized: string | null;
  status: Status;
  reasons: string[];
  suggestion?: string;
  checks: Checks;
}

export interface Summary {
  total: number;
  invalid: number;
  risky: number;
  unknown: number;
  likely_valid: number;
}

export interface VerifyResponse {
  summary: Summary;
  results: VerifyResult[];
  durationMs: number;
}

export interface CsvResponse extends VerifyResponse {
  column: string;
  rows: number;
  csv: string;
}

export interface ApiError {
  error: string;
}
