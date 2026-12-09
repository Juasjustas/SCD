// Shared little human: one or two colours and a hat.
// A two-colour choice is written "A/B": head and feet in A, body and arms in B.
const AV = {
  colors: ["#e5352b", "#2f7de1", "#1fa355", "#f39a1e", "#8b5cf6", "#ec5f9f", "#f2c230", "#14b0a6", "#2b2b2b", "#f4f1ea",
    "#1fa355/#f2c230", "#e5352b/#f2c230", "#2f7de1/#f39a1e", "#8b5cf6/#f2c230", "#ec5f9f/#14b0a6", "#2f7de1/#e5352b",
    "#1fa355/#8b5cf6", "#2b2b2b/#f39a1e", "#14b0a6/#f4f1ea", "#e5352b/#f4f1ea", "#2b2b2b/#ec5f9f", "#2f7de1/#f4f1ea",
    "#8b5cf6/#14b0a6", "#f39a1e/#1fa355"],
  hats: ["snapelis", "cilindras", "megzta", "skrybėlė", "karūna", "be kepurės"],
  esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); },
  // colour of an avatar (older saves used "shirt")
  col(a = {}) { const c = a.color || a.shirt; return AV.colors.includes(c) ? c : AV.colors[0]; },
  // [main, second] — the same colour twice for a one-colour figure
  pair(a) { const [m, s] = AV.col(a).split("/"); return [m, s || m]; },
  // CSS background for a swatch or chip: half and half for two colours
  bg(a) { const [m, s] = AV.pair(a); return m === s ? m : `linear-gradient(135deg,${m} 50%,${s} 50%)`; },
  light(hex) { const n = parseInt(hex.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8 & 255) * 587) + (n & 255) * 114) / 1000 > 150; },
  // darker version for the hat; lighter if the colour is already dark
  shade(hex) {
    const n = parseInt(hex.slice(1), 16), f = AV.light(hex) || (n >> 16) + (n >> 8 & 255) + (n & 255) > 200 ? .62 : 2.4;
    const c = s => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f + (f > 1 ? 30 : 0))));
    return "#" + [16, 8, 0].map(s => c(s).toString(16).padStart(2, "0")).join("");
  },
  // Returns an <svg> string, viewBox 40 x 66.
  svg(a = {}, cls = "") {
    const [c, b] = AV.pair(a), h = AV.shade(c), hat = AV.hats.includes(a.hat) ? a.hat : AV.hats[0];
    const eye = AV.light(c) ? "#1d1c1a" : "#fff";
    const hats = {
      "snapelis": `<path d="M10 16c0-6 4-9 10-9s10 3 10 9z" fill="${h}"/><path d="M20 14.4h14a1.6 1.6 0 0 1 0 3.2H20z" fill="${h}"/>`,
      "cilindras": `<rect x="13" y="-6" width="14" height="15" rx="1.5" fill="${h}"/><rect x="13" y="4.5" width="14" height="2.6" fill="rgba(255,255,255,.35)"/><rect x="8" y="8" width="24" height="3.2" rx="1.6" fill="${h}"/>`,
      "megzta": `<circle cx="20" cy="5" r="3.2" fill="${h}"/><path d="M10 15c0-6 4.5-9 10-9s10 3 10 9z" fill="${h}"/><rect x="9" y="13" width="22" height="4" rx="2" fill="${h}"/>`,
      "skrybėlė": `<path d="M13 11c0-6 3-8.5 7-8.5s7 2.5 7 8.5z" fill="${h}"/><ellipse cx="20" cy="11" rx="15" ry="3" fill="${h}"/>`,
      "karūna": `<path d="M11 12V2l4.5 5L20 0l4.5 7L29 2v10z" fill="#f2c230" stroke="#9a7413" stroke-width=".8" stroke-linejoin="round"/>`,
      "be kepurės": "",
    };
    return `<svg class="${cls}" viewBox="0 -10 40 66" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="20" cy="54" rx="11" ry="2.2" fill="rgba(0,0,0,.28)"/>
      <path d="M14 31 7.5 41M26 31l6.5 10" stroke="${b}" stroke-width="5" stroke-linecap="round"/>
      <rect x="12.5" y="28.5" width="15" height="17" rx="6" fill="${b}"/>
      <ellipse cx="15" cy="50" rx="4.8" ry="3.2" fill="${c}"/><ellipse cx="25" cy="50" rx="4.8" ry="3.2" fill="${c}"/>
      <circle cx="20" cy="17.5" r="9.5" fill="${c}"/>
      <circle cx="16.7" cy="18.5" r="1.4" fill="${eye}"/><circle cx="23.3" cy="18.5" r="1.4" fill="${eye}"/>
      ${hats[hat]}
    </svg>`;
  },
};
