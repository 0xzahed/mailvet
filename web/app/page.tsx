import { REPO_URL, STATUSES, STATUS_HELP } from '@/lib/format';
import { STATUS_LABEL } from '@/lib/types';
import { Icon, type IconName } from './components/Icon';
import { Verifier } from './components/Verifier';

const STEPS: { title: string; text: string; icon: IconName }[] = [
  { title: 'Syntax', text: 'RFC 5321 lengths, dot-atom rules and international domains (punycode).', icon: 'at' },
  { title: 'Mail server', text: 'MX records, A/AAAA fallback and the RFC 7505 “null MX” refusal.', icon: 'server' },
  { title: 'Signals', text: 'SPF, DMARC, disposable lists, role inboxes, typos and domain age.', icon: 'filter' },
  { title: 'Verdict', text: 'One clear status per address, with every reason that led to it.', icon: 'shield' },
];

const FEATURES: { title: string; text: string; icon: IconName }[] = [
  {
    title: 'Never sends an email',
    text: 'No SMTP, no port 25, no spam traps triggered. Works on any cloud host that blocks outbound mail.',
    icon: 'lock',
  },
  {
    title: 'Catches throwaway inboxes',
    text: 'Over 11,000 disposable domains from an open CC0 list, including their subdomains.',
    icon: 'trash',
  },
  {
    title: 'Fixes typos',
    text: 'abu@yahooo.com → abu@yahoo.com. Suggestions only when the typed domain really cannot get mail.',
    icon: 'edit',
  },
  {
    title: 'Reads the DNS',
    text: 'MX, null MX, SPF and DMARC, plus which provider hosts the mail: Google, Microsoft, Zoho and more.',
    icon: 'globe',
  },
  {
    title: 'Flags brand-new domains',
    text: 'Optional RDAP lookup marks domains registered in the last 30 days, a common sign of abuse.',
    icon: 'clock',
  },
  {
    title: 'Bulk and CSV',
    text: 'Paste up to 100 addresses or upload a 500-row CSV. Get the same file back with results added.',
    icon: 'file',
  },
];

const USE_CASES: { title: string; text: string; icon: IconName; points: string[] }[] = [
  {
    title: 'Sign-up forms',
    text: 'Stop fake and throwaway accounts at the door, and fix typos before the welcome email bounces.',
    icon: 'users',
    points: ['Disposable domains blocked', '“Did you mean gmail.com?”'],
  },
  {
    title: 'Lead lists',
    text: 'Upload a CSV, get it back with a status column. Drop the dead rows before your next campaign.',
    icon: 'file',
    points: ['500 rows per upload', 'Role inboxes flagged'],
  },
  {
    title: 'AI agents',
    text: 'Give Claude, Cursor or any MCP client a read-only tool that checks addresses on request.',
    icon: 'terminal',
    points: ['verify_email and verify_emails', 'No API key needed'],
  },
];

const EXAMPLES: Record<string, string> = {
  likely_valid: 'abu@gmail.com',
  risky: 'sales@mailinator.com',
  unknown: 'abu@slow-dns.example',
  invalid: 'abu@yahooo.com',
};

const FAQ: { q: string; a: string }[] = [
  {
    q: 'Does mailvet send anything to the address?',
    a: 'No. It never sends mail and never opens an SMTP connection. Only the domain part is looked up in DNS; the full address never leaves the server.',
  },
  {
    q: 'Can it prove that a mailbox exists?',
    a: 'No tool can, without sending mail. Gmail, Outlook and catch-all domains accept any address during a check. “Likely valid” means every check passed. For 100% proof, send a confirmation link.',
  },
  {
    q: 'Why do some results say “unknown”?',
    a: 'The DNS lookup timed out or failed. mailvet never blames the address for a network problem, so it says unknown instead of invalid. Try again a little later.',
  },
  {
    q: 'Is there an npm package?',
    a: 'Yes. The same engine ships as the mailvet package: a Node.js library, the mailvet command and the mailvet-mcp server. Install it with npm install mailvet.',
  },
  {
    q: 'What happens to the addresses I check?',
    a: 'Nothing is stored or logged. The server keeps no history, and the log line has only the method, path, status and timing.',
  },
  {
    q: 'Is it free?',
    a: 'Yes. mailvet is open source under the MIT license. Run it yourself as a web app, a CLI, a Node.js library or an MCP server for AI assistants.',
  },
];

const SNIPPETS: { label: string; code: string }[] = [
  {
    label: 'Library',
    code: `import { verifyEmail } from 'mailvet';

const result = await verifyEmail('abu@yahooo.com');
// { status: 'invalid', reasons: ['null_mx', 'possible_typo'],
//   suggestion: 'abu@yahoo.com', ... }`,
  },
  {
    label: 'CLI',
    code: `npx mailvet abu@example.com info@example.com
npx mailvet --csv leads.csv --out checked.csv`,
  },
  {
    label: 'MCP',
    code: `{
  "mcpServers": {
    "mailvet": { "command": "npx", "args": ["-y", "-p", "mailvet", "mailvet-mcp"] }
  }
}`,
  },
];

export default function Page() {
  return (
    <div className="site">
      <header className="nav">
        <div className="nav-inner">
          <a className="brand" href="#top" aria-label="mailvet home">
            <span className="brand-mark">
              <Icon name="mail" size={17} />
            </span>
            mailvet
          </a>
          <nav className="nav-links" aria-label="Sections">
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#developers">Developers</a>
            <a href="#faq">FAQ</a>
          </nav>
          <a className="nav-cta" href={REPO_URL} target="_blank" rel="noreferrer">
            <Icon name="github" size={16} />
            GitHub
          </a>
        </div>
      </header>

      <section className="hero" id="top">
        <div className="hero-glow" aria-hidden />
        <div className="hero-inner">
          <p className="eyebrow">Open-source email checker</p>
          <h1>
            Verify emails <span className="grad">without sending one.</span>
          </h1>
          <p className="lead">
            Catch bad, fake and throwaway addresses before they bounce. Syntax, mail servers, disposable
            domains and typos checked in seconds. Free and open source.
          </p>
          <Verifier />
        </div>
      </section>

      <section className="section" id="how">
        <div className="section-head">
          <span className="kicker">How it works</span>
          <h2>Four steps, zero emails</h2>
          <p>Every address goes through the same pipeline. Each failed check is reported, not hidden.</p>
        </div>
        <ol className="steps">
          {STEPS.map((step, index) => (
            <li key={step.title} className="step">
              <span className="step-n">{String(index + 1).padStart(2, '0')}</span>
              <span className="step-icon">
                <Icon name={step.icon} size={22} />
              </span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="section section-tint">
        <div className="section-head">
          <span className="kicker">Who it is for</span>
          <h2>Made for the moment before you send</h2>
          <p>Three places where one bad address costs you: sign-ups, campaigns and automation.</p>
        </div>
        <div className="uses">
          {USE_CASES.map((use) => (
            <article key={use.title} className="use">
              <div className="use-head">
                <span className="use-icon">
                  <Icon name={use.icon} size={20} />
                </span>
                <h3>{use.title}</h3>
              </div>
              <p>{use.text}</p>
              <ul>
                {use.points.map((point) => (
                  <li key={point}>
                    <Icon name="check" size={15} />
                    {point}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="section" id="features">
        <div className="section-head">
          <span className="kicker">Features</span>
          <h2>Everything you need before you hit send</h2>
          <p>Built for sign-up forms, lead lists and AI agents that need a quick, honest answer.</p>
        </div>
        <div className="features">
          {FEATURES.map((feature) => (
            <article key={feature.title} className="feature">
              <span className="feature-icon">
                <Icon name={feature.icon} size={22} />
              </span>
              <h3>{feature.title}</h3>
              <p>{feature.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section section-tint">
        <div className="section-head">
          <span className="kicker">Results</span>
          <h2>Four answers, no guessing</h2>
          <p>The worst result wins: invalid, then risky, then unknown, then likely valid.</p>
        </div>
        <div className="verdicts">
          {STATUSES.map((status) => (
            <article key={status} className={`verdict s-${status}`}>
              <span className="pill">{STATUS_LABEL[status]}</span>
              <code className="verdict-example">{EXAMPLES[status]}</code>
              <p>{STATUS_HELP[status]}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section dev" id="developers">
        <div className="dev-copy">
          <span className="kicker kicker-light">For developers</span>
          <h2>One engine, everywhere</h2>
          <p>
            Use the same checks as a Node.js library, a command-line tool, a Go HTTP API or an MCP server
            that lets Claude, Cursor and other AI assistants verify addresses for you.
          </p>
          <div className="install">
            <span className="install-prompt" aria-hidden>
              $
            </span>
            <code>npm install mailvet</code>
          </div>
          <ul className="dev-list">
            <li>
              <Icon name="check" size={16} /> Zero config, no API keys
            </li>
            <li>
              <Icon name="check" size={16} /> Never throws: DNS failures read as unknown
            </li>
            <li>
              <Icon name="check" size={16} /> Each domain looked up once per batch
            </li>
          </ul>
        </div>
        <div className="code-stack">
          {SNIPPETS.map((snippet) => (
            <figure key={snippet.label} className="code">
              <figcaption>
                <span className="dots" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                {snippet.label}
              </figcaption>
              <pre>
                <code>{snippet.code}</code>
              </pre>
            </figure>
          ))}
        </div>
      </section>

      <section className="section" id="faq">
        <div className="section-head">
          <span className="kicker">FAQ</span>
          <h2>Honest answers</h2>
        </div>
        <div className="faq">
          {FAQ.map((item) => (
            <details key={item.q}>
              <summary>
                {item.q}
                <Icon name="chevron" size={18} />
              </summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="cta-band">
        <h2>Clean your list before it bounces.</h2>
        <p>Free, open source and private by design.</p>
        <div className="cta-actions">
          <a className="btn-light" href="#check">
            Check an email
          </a>
          <a className="btn-outline" href={REPO_URL} target="_blank" rel="noreferrer">
            <Icon name="github" size={16} />
            View on GitHub
          </a>
        </div>
      </section>

      <footer className="footer">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="mail" size={15} />
          </span>
          mailvet
        </div>
        <p>
          “Likely valid” never proves the mailbox exists. DNS failures read as unknown, never invalid. Only the
          domain leaves the server.
        </p>
        <p className="footer-links">
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <span>MIT license</span>
        </p>
      </footer>
    </div>
  );
}
