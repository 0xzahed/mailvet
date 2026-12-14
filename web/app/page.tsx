'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  REASON_LABEL,
  STATUS_LABEL,
  type CsvResponse,
  type Status,
  type Summary,
  type VerifyResponse,
  type VerifyResult,
} from '@/lib/types';

const SAMPLE = `abu@gmail.com
info@acme.io
sales@mailinator.com
abu@yahooo.com
first.last@acme`;

const STATUSES: Status[] = ['invalid', 'risky', 'unknown', 'likely_valid'];

const LEGEND: Record<Status, string> = {
  invalid: 'Mail cannot be delivered: bad syntax, no mail server, null MX.',
  risky: 'Deliverable, but sending is a risk: disposable, role account, typo.',
  unknown: 'DNS gave no answer, so nothing can be claimed either way.',
  likely_valid: 'Every check passed — not proof the mailbox exists.',
};

function splitEmails(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const value = part.trim();
    if (value.length === 0 || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Data rows in a CSV, counting quoted line breaks as part of the field. */
function countCsvRows(text: string): number {
  let rows = 0;
  let inQuotes = false;
  let lineHasContent = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (lineHasContent) rows += 1;
      lineHasContent = false;
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      continue;
    }
    if (ch !== '\uFEFF' && ch.trim().length > 0) lineHasContent = true;
  }
  if (lineHasContent) rows += 1;
  return Math.max(0, rows - 1);
}

function authLabel(result: VerifyResult): string | null {
  const { spf, dmarc, domainAgeDays } = result.checks;
  const parts: string[] = [];
  if (spf !== undefined) parts.push(spf ? 'SPF ✓' : 'no SPF');
  if (dmarc !== undefined) parts.push(dmarc ? 'DMARC ✓' : 'no DMARC');
  if (domainAgeDays !== undefined) {
    parts.push(domainAgeDays >= 365 ? `${Math.floor(domainAgeDays / 365)}y old` : `${domainAgeDays}d old`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function hostLabel(result: VerifyResult): string {
  const parts: string[] = [];
  if (result.checks.provider) parts.push(result.checks.provider);
  if (result.checks.freeProvider) parts.push('free provider');
  if (result.checks.mx?.implicit) parts.push('A fallback');
  if (result.checks.mx?.nullMx) parts.push('null MX');
  if (result.checks.mx?.error) parts.push(result.checks.mx.error);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export default function Page() {
  const [mode, setMode] = useState<'emails' | 'csv'>('emails');
  const [raw, setRaw] = useState(SAMPLE);
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [checkDns, setCheckDns] = useState(true);
  const [checkAge, setCheckAge] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<VerifyResult[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [csvOut, setCsvOut] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [service, setService] = useState<'checking' | 'online' | 'offline'>('checking');
  const [dragging, setDragging] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const emails = useMemo(() => splitEmails(raw), [raw]);

  const checkHealth = useCallback(async () => {
    setService('checking');
    try {
      const response = await fetch('/api/health', { cache: 'no-store' });
      setService(response.ok ? 'online' : 'offline');
    } catch {
      setService('offline');
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  const reset = useCallback(() => {
    setResults([]);
    setSummary(null);
    setDuration(null);
    setCsvOut(null);
  }, []);

  const runEmails = useCallback(async () => {
    if (emails.length === 0) {
      setError('Type at least one address.');
      return;
    }
    if (emails.length > 100) {
      setError(`That is ${emails.length} addresses; the web limit is 100 per run.`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ emails, checkDns, checkDomainAge: checkDns && checkAge }),
      });
      const payload = (await response.json().catch(() => null)) as
        | VerifyResponse
        | { error?: string }
        | null;
      if (!response.ok) {
        throw new Error((payload as { error?: string } | null)?.error ?? `request failed (${response.status})`);
      }
      const data = payload as VerifyResponse;
      setResults(data.results);
      setSummary(data.summary);
      setDuration(data.durationMs);
      setCsvOut(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      reset();
    } finally {
      setPending(false);
    }
  }, [checkAge, checkDns, emails, reset]);

  const runCsv = useCallback(async () => {
    if (csvText.trim().length === 0) {
      setError('Choose a CSV file first.');
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch('/api/verify/csv', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv: csvText, checkDns, checkDomainAge: checkDns && checkAge }),
      });
      const payload = (await response.json().catch(() => null)) as
        | CsvResponse
        | { error?: string }
        | null;
      if (!response.ok) {
        throw new Error((payload as { error?: string } | null)?.error ?? `request failed (${response.status})`);
      }
      const data = payload as CsvResponse;
      setResults(data.results);
      setSummary(data.summary);
      setDuration(data.durationMs);
      setCsvOut(data.csv);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      reset();
    } finally {
      setPending(false);
    }
  }, [checkAge, checkDns, csvText, reset]);

  const submit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      if (pending) return;
      void (mode === 'emails' ? runEmails() : runCsv());
    },
    [mode, pending, runCsv, runEmails],
  );

  async function readFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    setCsvText(await file.text());
    setError(null);
  }

  async function copySuggestion(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      setTimeout(() => setCopied(null), 1200);
    } catch {
      setCopied(null);
    }
  }

  function downloadCsv() {
    if (csvOut === null) return;
    const blob = new Blob([csvOut], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName.length > 0 ? fileName.replace(/\.csv$/i, '') + '-verimail.csv' : 'verimail.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <h1>verimail</h1>
          <span>v0.1.0</span>
        </div>
        <div className="pills">
          <span className="pill safe">DNS only · no SMTP</span>
          <span className="pill">
            <strong>{service === 'online' ? 'service online' : service === 'offline' ? 'service offline' : 'checking…'}</strong>
          </span>
          <span className="pill">
            <strong>never</strong> sends mail
          </span>
        </div>
      </header>

      {service === 'offline' ? (
        <div className="notice" role="status">
          <span>
            The verification API is not running. Start it with <code>cd server &amp;&amp; go run ./cmd/server</code> — or run{' '}
            <code>npm run dev:all</code> from <code>web/</code> to start both.
          </span>
          <button type="button" className="ghost" onClick={() => void checkHealth()}>
            Retry
          </button>
        </div>
      ) : null}

      <div className="grid">
        <form className="card sticky" onSubmit={submit}>
          <div className="card-head">
            <h2>Check addresses</h2>
            <span className="pill">{emails.length} address{emails.length === 1 ? '' : 'es'}</span>
          </div>
          <div className="card-body">
            <div className="tabs" role="tablist" aria-label="Input mode">
              <button
                type="button"
                role="tab"
                className="tab"
                aria-selected={mode === 'emails'}
                onClick={() => setMode('emails')}
              >
                Paste addresses
              </button>
              <button
                type="button"
                role="tab"
                className="tab"
                aria-selected={mode === 'csv'}
                onClick={() => setMode('csv')}
              >
                CSV file
              </button>
            </div>

            {mode === 'emails' ? (
              <>
                <label className="sr-only" htmlFor="addr">
                  Email addresses
                </label>
                <textarea
                  id="addr"
                  value={raw}
                  spellCheck={false}
                  placeholder={'name@example.com\none per line'}
                  onChange={(event) => setRaw(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault();
                      void runEmails();
                    }
                  }}
                />
                <div className="hint">
                  <span>one per line, or comma separated</span>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: '2px 8px', fontSize: 11 }}
                    onClick={() => setRaw(SAMPLE)}
                  >
                    sample
                  </button>
                </div>
              </>
            ) : (
              <>
                <label
                  className={`dropzone${dragging ? ' active' : ''}`}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    void readFile(event.dataTransfer.files[0]);
                  }}
                >
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(event) => void readFile(event.target.files?.[0])}
                  />
                  <strong>Drop a CSV here</strong>
                  <small>or click to choose — the email column is detected automatically</small>
                </label>
                {fileName.length > 0 ? (
                  <div className="file-row">
                    <span>▸ {fileName}</span>
                    <span className="muted">{countCsvRows(csvText)} rows</span>
                  </div>
                ) : null}
              </>
            )}

            <label className="toggle">
              <input
                type="checkbox"
                checked={checkDns}
                onChange={(event) => setCheckDns(event.target.checked)}
              />
              <span className="toggle-label">
                <b>Check DNS</b>
                <small>{checkDns ? 'MX → A/AAAA, SPF, DMARC — one lookup per domain' : 'offline: syntax, disposable, role, typo'}</small>
              </span>
            </label>

            <label className="toggle">
              <input
                type="checkbox"
                checked={checkDns && checkAge}
                disabled={!checkDns}
                onChange={(event) => setCheckAge(event.target.checked)}
              />
              <span className="toggle-label">
                <b>Check domain age</b>
                <small>
                  {checkDns
                    ? 'RDAP lookup (domain only); under 30 days is risky'
                    : 'needs DNS checks on'}
                </small>
              </span>
            </label>

            {error !== null ? <div className="error" role="alert" style={{ marginTop: 12 }}>{error}</div> : null}

            <div className="actions">
              <button className="primary" type="submit" disabled={pending}>
                {pending ? <span className="spinner" aria-hidden /> : null}
                {pending ? 'Checking…' : mode === 'emails' ? 'Verify' : 'Verify CSV'}
              </button>
              {(results.length > 0 || error !== null) && !pending ? (
                <button type="button" className="ghost" onClick={reset}>
                  Clear
                </button>
              ) : null}
            </div>
          </div>
        </form>

        <section className="card">
          <div className="card-head">
            <h2>Results</h2>
            {csvOut !== null ? (
              <button type="button" className="ghost" onClick={downloadCsv}>
                Download CSV
              </button>
            ) : null}
          </div>

          {summary !== null ? (
            <div className="card-body" style={{ paddingBottom: 0 }}>
              <div className="summary-meta">
                <span>
                  {summary.total} checked
                  {duration !== null ? ` in ${duration < 1 ? '<1' : duration} ms` : ''}
                </span>
                <span>{checkDns ? 'DNS on' : 'DNS off'}</span>
              </div>
              <div className="summary" aria-live="polite">
                {STATUSES.map((status) => (
                  <div key={status} className={`stat ${status}`}>
                    <div className="n">{summary[status]}</div>
                    <div className="k">{STATUS_LABEL[status]}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {results.length === 0 ? (
            <div className="empty">
              <h3>No results yet</h3>
              <p>
                Paste a few addresses and press <strong>Verify</strong>. Nothing is sent and no SMTP is used —
                only DNS is queried, and only for the domain.
              </p>
              <div className="legend">
                {STATUSES.map((status) => (
                  <div key={status} className={status}>
                    <b>{STATUS_LABEL[status]}</b>
                    {LEGEND[status]}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '30%' }}>Address</th>
                    <th>Status</th>
                    <th style={{ width: '26%' }}>Why</th>
                    <th>Mail host</th>
                    <th>Suggestion</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((result, index) => (
                    <tr key={`${index}:${result.email}`}>
                      <td>
                        <span className="addr">
                          {result.email}
                          {result.normalized !== null && result.normalized !== result.email ? (
                            <span className="norm">→ {result.normalized}</span>
                          ) : null}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${result.status}`}>{STATUS_LABEL[result.status]}</span>
                      </td>
                      <td>
                        {result.reasons.length === 0 ? (
                          <span className="muted">all checks passed</span>
                        ) : (
                          <span className="reasons">
                            {result.reasons.map((reason) => (
                              <span key={reason} className="reason">
                                {REASON_LABEL[reason] ?? reason}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="muted">
                        {hostLabel(result)}
                        {authLabel(result) !== null ? <div className="sub">{authLabel(result)}</div> : null}
                      </td>
                      <td>
                        {result.suggestion ? (
                          <button
                            type="button"
                            className="suggestion"
                            onClick={() => void copySuggestion(result.suggestion ?? '')}
                            title="Copy suggestion"
                          >
                            {copied === result.suggestion ? 'copied ✓' : result.suggestion}
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <p className="foot">
        <strong>likely_valid</strong> means every check passed; it never means the mailbox exists. Only an SMTP
        conversation can tell, and even that is unreliable for Gmail, Outlook and catch-all domains — which is
        why this service never opens port 25. DNS timeouts give <code>unknown</code>, never <code>invalid</code>.
        Only the domain part leaves the server.
      </p>
    </div>
  );
}
