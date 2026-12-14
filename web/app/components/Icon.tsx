import type { IconType } from 'react-icons';
import {
  FiAlertTriangle,
  FiArrowRight,
  FiAtSign,
  FiCheck,
  FiChevronRight,
  FiClock,
  FiCopy,
  FiDownload,
  FiEdit3,
  FiFileText,
  FiFilter,
  FiGithub,
  FiGlobe,
  FiHelpCircle,
  FiLock,
  FiMail,
  FiServer,
  FiShield,
  FiTerminal,
  FiTrash2,
  FiUpload,
  FiUsers,
  FiX,
} from 'react-icons/fi';

/** Plain Feather line icons from react-icons, looked up by a short name. */
const ICONS = {
  alert: FiAlertTriangle,
  arrow: FiArrowRight,
  at: FiAtSign,
  check: FiCheck,
  chevron: FiChevronRight,
  clock: FiClock,
  copy: FiCopy,
  download: FiDownload,
  edit: FiEdit3,
  file: FiFileText,
  filter: FiFilter,
  github: FiGithub,
  globe: FiGlobe,
  help: FiHelpCircle,
  lock: FiLock,
  mail: FiMail,
  server: FiServer,
  shield: FiShield,
  terminal: FiTerminal,
  trash: FiTrash2,
  upload: FiUpload,
  users: FiUsers,
  x: FiX,
} satisfies Record<string, IconType>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  const Component = ICONS[name];
  return <Component size={size} className={className} aria-hidden focusable="false" />;
}
