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
import {
  MAX_ADDRESSES,
  REASON_TONE,
  SAMPLE,
  STATUSES,
  STATUS_HELP,
  TRY_EXAMPLES,
  checkRows,
  countCsvRows,
  mailHostSummary,
  splitEmails,
} from '@/lib/format';
import { Icon, type IconName } from './Icon';

type Mode = 'single' | 'bulk' | 'csv';

const STATUS_ICON: Record<Status, IconName> = {
  likely_valid: 'check',
  risky: 'alert',
  unknown: 'help',
  invalid: 'x',
};

function Switch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <label className={`switch${disabled ? ' is-disabled' : ''}`}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch-track" aria-hidden />
      <span>{label}</span>
    </label>
  );
}

export function Verifier() {
  const [mode, setMode] = useState<Mode>('single');
  const [single, setSingle] = useState('');
  const [raw, setRaw] = useState(SAMPLE);
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [checkDns, setCheckDns] = useState(true);
  const [checkAge, setCheckAge] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [results, setResults] = useState<VerifyResult[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [csvOut, setCsvOut] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [service, setService] = useState<'checking' | 'online' | 'offline'>('checking');
  const [listSize, setListSize] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [open, setOpen] = useState<Set<number>>(new Set());
  const resultsRef = useRef<HTMLElement>(null);

  const bulkEmails = useMemo(() => splitEmails(raw), [raw]);
  const csvRows = useMemo(() => countCsvRows(csvText), [csvText]);

  const checkHealth = useCallback(async () => {
    setService('checking');
    try {
      const response = await fetch('/api/health', { cache: 'no-store' });
      const body = (await response.json().catch(() => null)) as { disposableDomains?: number } | null;
      setService(response.ok ? 'online' : 'offline');
      if (response.ok && typeof body?.disposableDomains === 'number') setListSize(body.disposableDomains);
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
    setFilter('all');
    setOpen(new Set());
    setNotice(null);
  }, []);

  const run = useCallback(
    async (override?: string) => {
      if (pending) return;
      const isCsv = mode === 'csv';
      const emails =
        mode === 'single' ? splitEmails(override ?? single).slice(0, 1) : mode === 'bulk' ? bulkEmails : [];

      if (!isCsv && emails.length === 0) {
        setError(mode === 'single' ? 'Type an email address first.' : 'Paste at least one address.');
        return;
      }
      if (!isCsv && emails.length > MAX_ADDRESSES) {
        setError(`That is ${emails.length} addresses; the limit is ${MAX_ADDRESSES} per run.`);
        return;
      }
      if (isCsv && csvText.trim().length === 0) {
        setError('Choose a CSV file first.');
        return;
      }

      setPending(true);
      setError(null);
      setNotice(null);
      // Only send the flag when it is on, so an older API (which rejects
      // unknown fields) still serves the default request.
      const extra = checkDns && checkAge ? { checkDomainAge: true } : {};
      const send = (withExtra: boolean) =>
        fetch(isCsv ? '/api/verify/csv' : '/api/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            isCsv
              ? { csv: csvText, checkDns, ...(withExtra ? extra : {}) }
              : { emails, checkDns, ...(withExtra ? extra : {}) },
          ),
        });

      try {
        let response = await send(true);
        // An API built before domain age rejects the unknown field: retry without it.
        if (response.status === 400 && 'checkDomainAge' in extra) {
          const probe = (await response.clone().json().catch(() => null)) as { error?: string } | null;
          if (probe?.error === 'invalid JSON body') {
            response = await send(false);
            if (response.ok) {
              setNotice('Domain age was skipped: the running API is an older build. Restart it to enable it.');
            }
          }
        }
        const payload = (await response.json().catch(() => null)) as
          | (VerifyResponse & Partial<CsvResponse>)
          | { error?: string }
          | null;
        if (!response.ok || payload === null || !('results' in payload)) {
          throw new Error((payload as { error?: string } | null)?.error ?? `Request failed (${response.status}).`);
        }
        setResults(payload.results);
        setSummary(payload.summary);
        setDuration(payload.durationMs);
        setCsvOut(isCsv && typeof payload.csv === 'string' ? payload.csv : null);
        setFilter('all');
        // A single result opens straight away.
        setOpen(payload.results.length === 1 ? new Set([0]) : new Set());
        requestAnimationFrame(() =>
          resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Something went wrong.');
        setResults([]);
        setSummary(null);
      } finally {
        setPending(false);
      }
    },
    [bulkEmails, checkAge, checkDns, csvText, mode, pending, single],
  );

  async function readFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    setCsvText(await file.text());
    setError(null);
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      setTimeout(() => setCopied(null), 1400);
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
    link.download = fileName ? `${fileName.replace(/\.csv$/i, '')}-mailvet.csv` : 'mailvet.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  function toggleRow(index: number) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  const validAddresses = results
    .filter((result) => result.status === 'likely_valid')
    .map((result) => result.normalized ?? result.email);
  const validText = validAddresses.join('\n');

  const visible = results
    .map((result, index) => ({ result, index }))
    .filter(({ result }) => filter === 'all' || result.status === filter);

  const percent = (n: number): number =>
    summary !== null && summary.total > 0 ? Math.round((n / summary.total) * 100) : 0;

  const verifyLabel = pending
    ? 'Checking…'
    : mode === 'bulk'
      ? `Verify ${bulkEmails.length || ''} ${bulkEmails.length === 1 ? 'email' : 'emails'}`.replace('  ', ' ')
      : mode === 'csv'
        ? 'Verify CSV'
        : 'Verify';

  return (
    <>
      <div className="checker" id="check">
        {service === 'offline' ? (
          <div className="checker-banner" role="status">
            <Icon name="alert" />
            <span>
              The verification API is offline. Start it with <code>npm run dev:all</code> in <code>web/</code>.
            </span>
            <button type="button" onClick={() => void checkHealth()}>
              Retry
            </button>
          </div>
        ) : null}

        <div className="tabs" role="tablist" aria-label="How do you want to check?">
          {(
            [
              ['single', 'Single email', 'at'],
              ['bulk', 'Bulk list', 'users'],
              ['csv', 'CSV upload', 'file'],
            ] as const
          ).map(([value, label, icon]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              onClick={() => {
                setMode(value);
                setError(null);
              }}
            >
              <Icon name={icon} size={15} />
              {label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          {mode === 'single' ? (
            <div className="searchbar">
              <Icon name="mail" size={20} className="searchbar-icon" />
              <label className="sr-only" htmlFor="single">
                Email address
              </label>
              <input
                id="single"
                type="text"
                inputMode="email"
                autoComplete="off"
                spellCheck={false}
                placeholder="name@company.com"
                value={single}
                onChange={(event) => setSingle(event.target.value)}
              />
              <button className="cta" type="submit" disabled={pending}>
                {pending ? <span className="spinner" aria-hidden /> : null}
                {verifyLabel}
                {!pending ? <Icon name="arrow" size={16} /> : null}
              </button>
            </div>
          ) : mode === 'bulk' ? (
            <div className="bulk">
              <label className="sr-only" htmlFor="bulk">
                Email addresses
              </label>
              <textarea
                id="bulk"
                value={raw}
                spellCheck={false}
                autoComplete="off"
                placeholder={'one@company.com\ntwo@company.com'}
                onChange={(event) => setRaw(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    void run();
                  }
                }}
              />
              <div className="bulk-foot">
                <span className={bulkEmails.length > MAX_ADDRESSES ? 'over' : ''}>
                  {bulkEmails.length} / {MAX_ADDRESSES} unique · one per line or comma separated
                </span>
                <button type="button" className="text-btn" onClick={() => setRaw(SAMPLE)}>
                  Load sample
                </button>
              </div>
            </div>
          ) : (
            <label
              className={`drop${dragging ? ' is-active' : ''}${fileName ? ' has-file' : ''}`}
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
              <input type="file" accept=".csv,text/csv" onChange={(event) => void readFile(event.target.files?.[0])} />
              <span className="drop-icon">
                <Icon name="upload" size={22} />
              </span>
              {fileName ? (
                <>
                  <strong>{fileName}</strong>
                  <small>
                    {csvRows} row{csvRows === 1 ? '' : 's'} ready · click or drop to replace
                  </small>
                </>
              ) : (
                <>
                  <strong>Drop your CSV here, or click to browse</strong>
                  <small>Up to 500 rows. The email column is found automatically.</small>
                </>
              )}
            </label>
          )}

          <div className="checker-foot">
            <div className="checker-options">
              <Switch checked={checkDns} onChange={setCheckDns} label="DNS checks" />
              <Switch
                checked={checkDns && checkAge}
                disabled={!checkDns}
                onChange={setCheckAge}
                label="Domain age"
              />
            </div>
            {mode === 'single' ? (
              <div className="try">
                <span>Try:</span>
                {TRY_EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setSingle(example);
                      void run(example);
                    }}
                  >
                    {example}
                  </button>
                ))}
              </div>
            ) : (
              <button className="cta" type="submit" disabled={pending}>
                {pending ? <span className="spinner" aria-hidden /> : null}
                {verifyLabel}
              </button>
            )}
          </div>

          {error !== null ? (
            <div className="msg msg-error" role="alert">
              {error}
            </div>
          ) : null}
          {notice !== null ? (
            <div className="msg msg-notice" role="status">
              {notice}
            </div>
          ) : null}
        </form>
      </div>

      <ul className="trust" aria-label="Facts">
        <li>
          <Icon name="trash" size={16} />
          <b>{listSize !== null ? listSize.toLocaleString('en-US') : '11,000+'}</b> disposable domains
        </li>
        <li>
          <Icon name="lock" size={16} />
          <b>0</b> emails sent
        </li>
        <li>
          <Icon name="shield" size={16} />
          No SMTP, port 25 closed
        </li>
        <li>
          <span className={`live is-${service}`} aria-hidden />
          API {service === 'online' ? 'online' : service === 'offline' ? 'offline' : 'connecting'}
        </li>
      </ul>

      {summary !== null && results.length > 0 ? (
        <section className="report" ref={resultsRef} aria-live="polite">
          <div className="report-head">
            <div>
              <h2>Your results</h2>
              <p>
                {summary.total} checked{duration !== null ? ` in ${duration < 1 ? '<1' : duration} ms` : ''}
                {checkDns ? '' : ' · offline mode'}
              </p>
            </div>
            <div className="report-actions">
              {validAddresses.length > 0 && results.length > 1 ? (
                <button type="button" className="ghost-btn" onClick={() => void copy(validText)}>
                  <Icon name="copy" size={15} />
                  {copied === validText ? 'Copied' : `Copy ${validAddresses.length} valid`}
                </button>
              ) : null}
              {csvOut !== null ? (
                <button type="button" className="ghost-btn" onClick={downloadCsv}>
                  <Icon name="download" size={15} />
                  Download CSV
                </button>
              ) : null}
              <button type="button" className="ghost-btn" onClick={reset}>
                Clear
              </button>
            </div>
          </div>

          {results.length > 1 ? (
            <div className="stat-grid" role="group" aria-label="Filter by status">
              {STATUSES.map((status) => (
                <button
                  key={status}
                  type="button"
                  className={`stat s-${status}`}
                  aria-pressed={filter === status}
                  disabled={summary[status] === 0}
                  title={STATUS_HELP[status]}
                  onClick={() => setFilter(filter === status ? 'all' : status)}
                >
                  <span className="stat-icon">
                    <Icon name={STATUS_ICON[status]} size={16} />
                  </span>
                  <span className="stat-n">{summary[status]}</span>
                  <span className="stat-k">{STATUS_LABEL[status]}</span>
                  <span className="stat-bar">
                    <span style={{ width: `${percent(summary[status])}%` }} />
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {filter !== 'all' ? (
            <p className="filter-note">
              Showing {STATUS_LABEL[filter]} only ·{' '}
              <button type="button" className="text-btn" onClick={() => setFilter('all')}>
                show all
              </button>
            </p>
          ) : null}

          <ul className="cards">
            {visible.map(({ result, index }) => {
              const expanded = open.has(index);
              const host = mailHostSummary(result);
              return (
                <li key={`${index}:${result.email}`} className={`card s-${result.status}`}>
                  <button
                    type="button"
                    className="card-main"
                    aria-expanded={expanded}
                    onClick={() => toggleRow(index)}
                  >
                    <span className="card-icon">
                      <Icon name={STATUS_ICON[result.status]} size={18} />
                    </span>
                    <span className="card-body">
                      <span className="card-top">
                        <span className="addr">{result.email}</span>
                        <span className="pill">{STATUS_LABEL[result.status]}</span>
                      </span>
                      <span className="card-sub">
                        {result.reasons.length === 0 ? (
                          <span className="passed">All checks passed</span>
                        ) : (
                          result.reasons.map((reason) => (
                            <span key={reason} className={`tag t-${REASON_TONE[reason] ?? 'neutral'}`}>
                              {REASON_LABEL[reason] ?? reason}
                            </span>
                          ))
                        )}
                        {host ? <span className="host">{host}</span> : null}
                      </span>
                    </span>
                    <Icon name="chevron" size={18} className={`chev${expanded ? ' is-open' : ''}`} />
                  </button>

                  {result.suggestion ? (
                    <div className="suggest">
                      <Icon name="edit" size={16} />
                      <span>
                        Did you mean <b>{result.suggestion}</b>?
                      </span>
                      <button type="button" onClick={() => void copy(result.suggestion ?? '')}>
                        {copied === result.suggestion ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  ) : null}

                  {expanded ? (
                    <div className="checks">
                      {checkRows(result).map((row) => (
                        <div key={row.label} className={`check t-${row.tone}`}>
                          <span className="check-dot" aria-hidden />
                          <span className="check-label">{row.label}</span>
                          <span className="check-value">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
