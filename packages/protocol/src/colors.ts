// Calibrated Antigravity light-studio palette for crisp pure-white canvas surfaces.

export interface ColorToken {
  name: string;
  hex: string;
  softBg: string;
  border: string;
  text: string;
}

export const PALETTE: Record<string, ColorToken> = {
  ink: {
    name: 'ink',
    hex: '#121317',
    softBg: '#FFFFFF',
    border: 'rgba(33, 34, 38, 0.10)',
    text: '#121317',
  },
  slate: {
    name: 'slate',
    hex: '#45474D',
    softBg: '#F8F9FC',
    border: 'rgba(33, 34, 38, 0.07)',
    text: '#45474D',
  },
  blue: {
    name: 'blue',
    hex: '#3279F9',
    softBg: '#F3F7FF',
    border: 'rgba(50, 121, 249, 0.22)',
    text: '#1A5FD1',
  },
  indigo: {
    name: 'indigo',
    hex: '#4F5BD5',
    softBg: '#F5F6FE',
    border: 'rgba(79, 91, 213, 0.20)',
    text: '#3943A8',
  },
  violet: {
    name: 'violet',
    hex: '#8448B5',
    softBg: '#FAF6FD',
    border: 'rgba(132, 72, 181, 0.20)',
    text: '#673194',
  },
  pink: {
    name: 'pink',
    hex: '#D42E63',
    softBg: '#FDF5F8',
    border: 'rgba(212, 46, 99, 0.20)',
    text: '#A51E4A',
  },
  red: {
    name: 'red',
    hex: '#D93025',
    softBg: '#FEF4F3',
    border: 'rgba(217, 48, 37, 0.20)',
    text: '#B3261E',
  },
  orange: {
    name: 'orange',
    hex: '#C95A08',
    softBg: '#FDF7F2',
    border: 'rgba(201, 90, 8, 0.22)',
    text: '#994300',
  },
  amber: {
    name: 'amber',
    hex: '#B06000',
    softBg: '#FEF8F0',
    border: 'rgba(176, 96, 0, 0.22)',
    text: '#8A4B00',
  },
  yellow: {
    name: 'yellow',
    hex: '#A37A00',
    softBg: '#FDFBF0',
    border: 'rgba(163, 122, 0, 0.22)',
    text: '#7A5B00',
  },
  emerald: {
    name: 'emerald',
    hex: '#188038',
    softBg: '#F2FAF5',
    border: 'rgba(24, 128, 56, 0.20)',
    text: '#136B2E',
  },
  green: {
    name: 'green',
    hex: '#1E8E3E',
    softBg: '#F2FAF4',
    border: 'rgba(30, 142, 62, 0.20)',
    text: '#166E2F',
  },
  teal: {
    name: 'teal',
    hex: '#0B7B9E',
    softBg: '#F3F9FC',
    border: 'rgba(11, 123, 158, 0.22)',
    text: '#085E7A',
  },
  cyan: {
    name: 'cyan',
    hex: '#0E7C90',
    softBg: '#F2FAFB',
    border: 'rgba(14, 124, 144, 0.22)',
    text: '#0A5E6E',
  },
};

export function resolveColor(input?: string, fallback = 'blue'): ColorToken {
  if (!input) return PALETTE[fallback] ?? PALETTE.blue;
  const cleaned = input.trim().replace(/^#/, '').toLowerCase();
  if (PALETTE[cleaned]) return PALETTE[cleaned];
  if (/^[0-9a-f]{3,8}$/i.test(cleaned)) {
    const hex = `#${cleaned}`;
    return {
      name: hex,
      hex,
      softBg: `${hex}0F`,
      border: `${hex}33`,
      text: hex,
    };
  }
  return PALETTE[fallback] ?? PALETTE.blue;
}
