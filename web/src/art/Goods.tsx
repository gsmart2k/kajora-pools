// The picture is the progress bar: it fills as shares sell. Mine are a third colour.

import { useId } from "react";

export type Kind = "cow" | "sack" | "basket" | "crate";
export type Tone = { others: string; mine: string; empty: string; line: string; detail: string };

export function kindOf(title: string): Kind {
  if (/\b(cow|beef|bull|goat|ram|meat|cattle)\b/i.test(title)) return "cow";
  if (/\b(rice|beans?|garri|flour|sugar|yam|maize|corn|salt|cement|feed)\b/i.test(title)) return "sack";
  if (/\b(tomato(es)?|peppers?|onions?|fruits?|oranges?|mango(es)?|basket)\b/i.test(title)) {
    return "basket";
  }
  return "crate";
}

export const TONES: Record<Kind, Tone> = {
  cow: { others: "#FFB81C", mine: "#FFFFFF", empty: "#4E070B", line: "#7A1216", detail: "#FFFFFF" },
  sack: { others: "#FFFFFF", mine: "#7A1216", empty: "#D98E00", line: "#FFB81C", detail: "#7A1216" },
  basket: { others: "#C8231C", mine: "#FFB81C", empty: "none", line: "#FFFFFF", detail: "#0B4A38" },
  crate: { others: "#FFB81C", mine: "#FFFFFF", empty: "#07362A", line: "#0B4A38", detail: "#07362A" },
};

interface Props {
  kind: Kind;
  shares: number;
  sold: number;
  mine: number;
  label: string;
}

type Owner = "others" | "mine" | "empty";

/** Spreads any number of shares over a fixed number of pieces, never rounding a holding away. */
export function pieces(count: number, { shares, sold, mine }: Omit<Props, "kind" | "label">): Owner[] {
  const scale = (n: number) => (n === 0 ? 0 : Math.max(1, Math.round((n / shares) * count)));
  const full = sold >= shares;
  const mineCount = Math.min(scale(mine), count);
  const room = count - mineCount - (full ? 0 : 1);
  const othersCount = full ? count - mineCount : Math.max(0, Math.min(scale(sold - mine), room));
  return Array.from({ length: count }, (_, i) =>
    i < othersCount ? "others" : i < othersCount + mineCount ? "mine" : "empty",
  );
}

export function Goods(props: Props) {
  const Art = { cow: Cow, sack: Sack, basket: Basket, crate: Crate }[props.kind];
  return <Art {...props} />;
}

const BODY =
  "M66 70C84 60 96 58 104 48C110 30 126 24 138 34C146 42 148 54 164 57C200 62 246 56 290 52C314 50 332 58 336 80C339 102 334 122 327 140L320 162L323 190L319 230H300L301 192L288 164C280 152 268 150 256 154C222 164 184 166 150 158L146 180L143 230H124L122 182L112 164C100 160 92 146 88 128C82 116 74 108 62 104Z";
const CUTS = [
  "M256 0H360V106H256Z",
  "M256 106H360V174H256Z",
  "M106 0H160V108H104Z",
  "M160 0H208V108H160Z",
  "M104 108H154V174H84Z",
  "M208 0H256V106L208 108Z",
  "M154 108L256 106V174H154Z",
  "M40 0H106L104 108L84 170L30 130Z",
];

function Cow({ label, ...split }: Props) {
  const clip = useId();
  const tone = TONES.cow;
  const owners = pieces(CUTS.length, split);
  return (
    <svg role="img" aria-label={label} viewBox="0 4 360 236" className="goods">
      <clipPath id={clip}>
        <path d={BODY} />
      </clipPath>
      <path d="M334 74C346 84 346 116 342 146" fill="none" stroke={tone.empty} strokeWidth="7" strokeLinecap="round" />
      <path d="M336 142C346 142 350 156 344 170C336 164 334 152 336 142Z" fill={tone.empty} />
      <g clipPath={`url(#${clip})`}>
        <rect width="360" height="240" fill={tone.empty} />
        {CUTS.map((cut, i) => (
          <path key={cut} d={cut} fill={tone[owners[i]]} className="piece" />
        ))}
        <path
          d="M106 0L104 108L84 174M160 0V108M208 0V108M256 0V174M104 108H154L256 106H360M154 108V174M84 174H360"
          fill="none"
          stroke={tone.line}
          strokeWidth="5"
        />
      </g>
      <g fill={tone.detail}>
        <path d="M50 60C34 48 26 28 34 8C40 26 50 40 64 52Z" />
        <path d="M66 56C62 40 66 22 82 10C78 28 78 42 80 54Z" />
      </g>
      <path d="M44 62C56 52 72 54 80 64C84 78 76 96 64 106L46 128C40 136 24 138 18 130C13 122 18 112 24 104Z" fill={tone.empty} />
      <path d="M72 70C86 66 98 72 104 82C92 90 78 86 72 78Z" fill={tone.empty} stroke={tone.line} strokeWidth="4" />
      <circle cx="50" cy="84" r="4.5" fill={tone.others} />
      <path d="M23 122C26 125 30 125 33 122" fill="none" stroke={tone.others} strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const SACK = "M22 18C34 24 78 24 90 18C100 40 106 78 98 116C80 124 32 124 14 116C6 78 12 40 22 18Z";

function Sack({ label, shares, sold, mine }: Props) {
  const clip = useId();
  const tone = TONES.sack;
  const level = (count: number) => 121 - (count / shares) * 98;
  const wave = (y: number) => `M0 ${y + 3}C20 ${y - 4} 40 ${y + 6} 60 ${y}C80 ${y - 6} 96 ${y + 4} 112 ${y}V124H0Z`;
  return (
    <svg role="img" aria-label={label} viewBox="0 0 112 124" className="goods">
      <clipPath id={clip}>
        <path d={SACK} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="112" height="124" fill={tone.empty} />
        {mine > 0 && <path d={wave(level(sold))} fill={tone.mine} />}
        {sold > mine && <path d={wave(level(sold - mine))} fill={tone.others} />}
        {Array.from({ length: shares - 1 }, (_, i) => (
          <path key={i} d={`M0 ${level(i + 1)}H10`} stroke={tone.detail} strokeWidth="2" transform="translate(10 0)" />
        ))}
      </g>
      <path d="M18 4L30 14H82L94 4L90 20C78 26 34 26 22 20Z" fill={tone.detail} />
    </svg>
  );
}

const TOMATOES = [
  [34, 48],
  [106, 48],
  [70, 46],
  [50, 24],
  [88, 24],
  [69, 5],
];

function Basket({ label, ...split }: Props) {
  const tone = TONES.basket;
  const owners = pieces(TOMATOES.length, split);
  return (
    <svg role="img" aria-label={label} viewBox="0 -16 140 130" className="goods">
      {TOMATOES.map(([x, y], i) =>
        owners[i] === "empty" ? (
          <circle key={i} cx={x} cy={y} r="16" fill="none" stroke={tone.detail} strokeWidth="2.5" strokeDasharray="6 5" />
        ) : (
          <circle key={i} cx={x} cy={y} r="18" fill={tone[owners[i]]} className="piece" />
        ),
      )}
      <path d="M8 52H132L114 112H26Z" fill={tone.detail} />
      <path d="M15 72H125M21 92H119M44 54L50 112M70 54V112M96 54L90 112" stroke={tone.line} strokeWidth="3" fill="none" />
    </svg>
  );
}

function Crate({ label, ...split }: Props) {
  const tone = TONES.crate;
  const owners = pieces(8, split);
  return (
    <svg role="img" aria-label={label} viewBox="0 0 140 112" className="goods">
      <rect width="140" height="112" fill={tone.detail} />
      {owners.map((owner, i) => (
        <rect
          key={i}
          x={8 + (i % 4) * 32}
          y={56 - Math.floor(i / 4) * 48}
          width="28"
          height="44"
          fill={tone[owner]}
          className="piece"
        />
      ))}
    </svg>
  );
}

export function BullHead() {
  return (
    <svg aria-hidden="true" width="74" height="62" viewBox="0 0 74 62" className="bull">
      <path d="M18 26C6 20 2 10 6 0C10 8 15 13 23 18C22 10 25 4 33 0C31 7 31 12 33 18H41C43 12 43 7 41 0C49 4 52 10 51 18C59 13 64 8 68 0C72 10 68 20 56 26L68 28C66 36 60 38 54 36L49 54C46 63 28 63 25 54L20 36C14 38 8 36 6 28Z" />
    </svg>
  );
}
