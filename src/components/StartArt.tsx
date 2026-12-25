/** The lines that burst around a cry: thin wedges, from the edges to a hole in the middle. */
function burst(cx: number, cy: number, hole: number, reach: number, count: number): string {
  let d = '';
  const at = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * 0.72 * Math.sin(a)).toFixed(1)}`;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * 2 * Math.PI;
    const wide = 0.012 + 0.03 * (((i * 7) % 5) / 5);
    d += `M${at(hole * (1 + 0.4 * (((i * 11) % 7) / 7)), a)}L${at(reach, a - wide)}L${at(reach, a + wide)}Z`;
  }
  return d;
}

const INK = '#161618';

/** Three pages of manga in black and white, each saying hello in another language. */
export function StartArt() {
  return (
    <svg className="start-art" viewBox="0 0 330 208" aria-hidden="true">
      <defs>
        <pattern id="tone" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <circle cx="2.5" cy="2.5" r="1.15" fill={INK} />
        </pattern>
        <clipPath id="panel-left">
          <rect x="34" y="42" width="82" height="62" />
        </clipPath>
        <clipPath id="panel-right">
          <rect x="214" y="104" width="82" height="62" />
        </clipPath>
        <clipPath id="panel-middle">
          <rect x="109" y="18" width="112" height="98" />
        </clipPath>
      </defs>
      <g transform="rotate(-9 75 108)">
        <rect className="art-sheet" x="26" y="34" width="98" height="140" rx="5" />
        <g clipPath="url(#panel-left)">
          <path d={burst(75, 73, 24, 90, 40)} fill={INK} />
        </g>
        <rect className="art-frame" x="34" y="42" width="82" height="62" />
        <rect x="34" y="111" width="82" height="55" fill="url(#tone)" />
        <path d="M34 166v-22h10v-12h13v18h8v-28h14v20h9v-10h12v16h9v18z" fill={INK} />
        <rect className="art-frame" x="34" y="111" width="82" height="55" />
        <ellipse className="art-cry" cx="75" cy="73" rx="29" ry="15" />
        <text x="75" y="78.5" fontSize="15">
          안녕!
        </text>
      </g>
      <g transform="rotate(9 255 108)">
        <rect className="art-sheet" x="206" y="34" width="98" height="140" rx="5" />
        <rect x="214" y="42" width="82" height="55" fill={INK} />
        <circle cx="272" cy="62" r="12" fill="#fff" />
        <path d="M214 97l18-26 11 14 14-22 39 34z" fill="#fff" />
        <rect className="art-frame" x="214" y="42" width="82" height="55" />
        <g clipPath="url(#panel-right)">
          <rect x="214" y="104" width="82" height="62" fill="url(#tone)" />
        </g>
        <rect className="art-frame" x="214" y="104" width="82" height="62" />
        <ellipse className="art-cry" cx="255" cy="135" rx="36" ry="15" />
        <text x="255" y="139.5" fontSize="12.5">
          こんにちは
        </text>
      </g>
      <g>
        <rect className="art-sheet" x="100" y="9" width="130" height="188" rx="6" />
        <g clipPath="url(#panel-middle)">
          <path d={burst(165, 67, 42, 130, 64)} fill={INK} />
        </g>
        <rect className="art-frame" x="109" y="18" width="112" height="98" />
        <rect x="109" y="124" width="52" height="64" fill={INK} />
        {/* A look: an eye under a lock of hair. */}
        <path d="M113 158c9-13 31-16 44-4-6 14-32 18-44 4z" fill="#fff" />
        <circle cx="137" cy="156" r="8" fill={INK} />
        <circle cx="134" cy="153" r="2.4" fill="#fff" />
        <path d="M111 145c14-13 34-15 48-6" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" />
        <rect className="art-frame" x="109" y="124" width="52" height="64" />
        <rect x="169" y="124" width="52" height="64" fill="url(#tone)" />
        <path d="M169 188v-18l11-20 8 13 9-27 12 24 12-8v36z" fill={INK} />
        <rect className="art-frame" x="169" y="124" width="52" height="64" />
        <path className="art-cry" d="M122 67c0-15 19-25 43-25s43 10 43 25-19 25-43 25c-5 0-10-.4-14-1.3l-15 11 3-15c-10-5-17-11-17-19.7z" />
        <text x="165" y="73.5" fontSize="18">
          Bonjour !
        </text>
      </g>
    </svg>
  );
}
