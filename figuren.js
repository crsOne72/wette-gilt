// Figuren und Siegersprüche zum Einsatz. Reine Anzeige: liest nur den Einsatztext, speichert nichts.
window.WGFiguren = (() => {
'use strict';
const NEIN = /\b(kein\w*|ohne|nicht|nie|verzicht\w*)\b/i; // „Einen Monat keine Pizza“ ist keine Pizza
const ARTEN = [
  ['pizza', /pizza/i, 'Die Pizza geht auf dich, '],
  ['schwamm', /abwasch|abwäsch|spült|spülen|geschirr/i, 'Der Abwasch gehört dir, '],
  ['krug', /\bbier|kasten bier|radler/i, 'Das Bier geht auf dich, '],
  ['topf', /essen\b|kocht|kochen|frühstück|kuchen|backt|backen|grill/i, 'Du bist dran, ']
];
const finde = einsatz => { const t = String(einsatz || ''); return NEIN.test(t) ? null : ARTEN.find(a => a[1].test(t)) || null; };
// Körper und Augenhöhe. Neue Figur: hier einen Körper und oben eine Zeile ergänzen.
const KOERPER = {
  pizza: ['<path d="M50 52 104 150 152 50Z" fill="#a9c0ae"/><path d="M40 52Q38 34 58 32 100 14 146 28 164 32 161 48 158 60 146 57 100 44 56 61 42 63 40 52Z" fill="#f5f7f7"/><circle cx="72" cy="69" r="7" fill="#35634d"/><circle cx="133" cy="68" r="7" fill="#35634d"/><circle cx="104" cy="131" r="6" fill="#35634d"/>', 84],
  schwamm: ['<rect x="54" y="40" width="94" height="102" rx="14" fill="#a9c0ae"/><path d="M54 62V54Q54 40 68 40H134Q148 40 148 54V62Q125 70 101 62 78 55 54 62Z" fill="#35634d"/><circle cx="68" cy="122" r="6" fill="#f5f7f7"/><circle cx="134" cy="126" r="5" fill="#f5f7f7"/><circle cx="60" cy="28" r="9" fill="#f5f7f7"/><circle cx="78" cy="19" r="6" fill="#f5f7f7"/>', 88],
  krug: ['<path d="M144 70H158Q172 72 171 94 170 118 144 118"/><path d="M58 52H146L140 142H64Z" fill="#a9c0ae"/><path d="M50 56Q40 38 60 34 68 18 86 27 102 12 118 26 138 18 144 35 162 40 152 57 142 68 130 58 120 72 108 59 92 70 84 58 66 68 50 56Z" fill="#f5f7f7"/>', 92],
  topf: ['<path d="M48 88H32M154 88H170"/><path d="M48 70H154V122Q154 142 134 142H68Q48 142 48 122Z" fill="#a9c0ae"/><path d="M42 70Q50 42 101 42 152 42 160 70Z" fill="#f5f7f7"/><circle cx="101" cy="34" r="8" fill="#35634d"/><path d="M66 26Q60 18 67 10M136 26Q130 18 137 10"/>', 96],
  pokal: ['<path d="M56 50H38Q34 84 62 92M146 50H164Q168 84 140 92"/><path d="M54 36H148Q150 112 114 122V134H88V122Q52 112 54 36Z" fill="#a9c0ae"/><rect x="76" y="130" width="50" height="14" rx="4" fill="#35634d"/><path d="M50 36H152" stroke-width="9"/>', 72]
};
function svg(einsatz, breite = 96, traurig = false) {
  const [koerper, y] = KOERPER[(finde(einsatz) || ['pokal'])[0]];
  const augen = `<ellipse cx="90" cy="${y}" rx="8" ry="11" fill="#f5f7f7"/><ellipse cx="114" cy="${y}" rx="8" ry="11" fill="#f5f7f7"/><g fill="#20272a" stroke="none"><ellipse cx="${traurig ? 90 : 93}" cy="${y + 3}" rx="4" ry="6"/><ellipse cx="${traurig ? 114 : 117}" cy="${y + 3}" rx="4" ry="6"/></g>`;
  const mund = traurig ? `<path d="M92 ${y + 27}Q102 ${y + 17} 112 ${y + 27}M80 ${y - 13}L92 ${y - 18}M124 ${y - 13}L112 ${y - 18}"/>` : `<path d="M88 ${y + 17}Q102 ${y + 22} 116 ${y + 16} 112 ${y + 33} 102 ${y + 33} 92 ${y + 32} 88 ${y + 17}Z" fill="#35634d"/>`;
  const glieder = traurig
    ? '<path d="M58 96Q36 118 38 142M146 96Q166 118 164 142M92 138V176M114 138V176"/><g fill="#f5f7f7"><circle cx="38" cy="148" r="10"/><circle cx="164" cy="148" r="10"/><path d="M98 188H68Q66 174 84 174L98 170ZM108 188H138Q140 174 122 174L108 170Z"/></g>'
    : '<path d="M60 92Q34 92 30 116M144 92Q172 100 176 70M94 134Q90 164 54 160M112 134Q142 142 140 174"/><g fill="#f5f7f7"><circle cx="30" cy="122" r="11"/><circle cx="176" cy="62" r="12"/><path d="M58 150 54 172 34 186Q24 180 32 166L38 148Z"/><path d="M130 172 148 168Q152 176 172 178 178 190 168 192H132Z"/></g><path d="M170 58h9M170 64h9M8 96h14M2 108h14M12 176h-10M186 40l6-10M196 50l10-5"/>';
  return `<svg class="figur" width="${breite}" height="${breite}" viewBox="0 0 200 200" fill="none" stroke="#35634d" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glieder}${koerper}${augen}${mund}</svg>`;
}
// name muss schon mit esc() gesichert sein
const spruch = (einsatz, name) => ((finde(einsatz) || [])[2] || 'Du bist dran, ') + name + '.';
return { svg, spruch };
})();
