import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

export function FilmReelIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.2" />
      <circle cx="12" cy="6.6" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="17.1" cy="10.3" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15.2" cy="16.4" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="8.8" cy="16.4" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="6.9" cy="10.3" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SoundOnIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
      <path d="M11 5L6 9H3v6h3l5 4V5z" strokeLinejoin="round" />
      <path d="M15.5 8.5a5 5 0 010 7" strokeLinecap="round" />
      <path d="M18.5 5.5a9 9 0 010 13" strokeLinecap="round" />
    </svg>
  );
}

export function SoundOffIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
      <path d="M11 5L6 9H3v6h3l5 4V5z" strokeLinejoin="round" />
      <path d="M16 9l5 6m0-6l-5 6" strokeLinecap="round" />
    </svg>
  );
}

export function GavelIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
      <path d="M14 4l6 6-2.5 2.5-6-6L14 4z" strokeLinejoin="round" />
      <path d="M9.5 8.5l6 6" strokeLinecap="round" />
      <path d="M12.5 11.5L5 19" strokeLinecap="round" strokeWidth={2.2} />
      <path d="M3 20h10" strokeLinecap="round" />
    </svg>
  );
}

export function TicketIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
      <path
        d="M3 8a2 2 0 012-2h14a2 2 0 012 2v2a2 2 0 000 4v2a2 2 0 01-2 2H5a2 2 0 01-2-2v-2a2 2 0 000-4V8z"
        strokeLinejoin="round"
      />
      <path d="M15 6v12" strokeDasharray="2.5 2.5" />
    </svg>
  );
}

export function ProjectorIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
      <circle cx="8" cy="7" r="3" />
      <circle cx="15" cy="7" r="2.5" />
      <rect x="4" y="11" width="13" height="7" rx="1.5" />
      <path d="M17 13l4-2v7l-4-2v-3z" strokeLinejoin="round" />
    </svg>
  );
}

export function ForwardSkipIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
      <path d="M5 5l8 7-8 7V5z" strokeLinejoin="round" />
      <path d="M13 5l8 7-8 7V5z" strokeLinejoin="round" />
    </svg>
  );
}

export function GarlandStarIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M12 2l2.3 5.2L20 8l-4.2 3.9 1 5.7L12 14.9l-4.8 2.7 1-5.7L4 8l5.7-.8L12 2z" />
    </svg>
  );
}
