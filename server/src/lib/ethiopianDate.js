// Gregorian <-> Ethiopian calendar conversion (SRS localization). Canonical storage stays Gregorian/UTC.
const MONTHS = ['Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit', 'Megabit', 'Miazia', 'Genbot', 'Sene', 'Hamle', 'Nehase', 'Pagume'];
const EPOCH = 1723856;

function gregorianToJdn(y, m, d) {
  const a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
  return d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
}
function jdnToEthiopian(jdn) {
  const r = (jdn - EPOCH) % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  return {
    year: 4 * Math.floor((jdn - EPOCH) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460),
    month: Math.floor(n / 30) + 1, day: (n % 30) + 1,
  };
}
function jdnToGregorian(jdn) {
  const f = jdn + 1401 + Math.floor((Math.floor((4 * jdn + 274277) / 146097) * 3) / 4) - 38;
  const e = 4 * f + 3, g = Math.floor((e % 1461) / 4), h = 5 * g + 2;
  const day = Math.floor((h % 153) / 5) + 1, month = ((Math.floor(h / 153) + 2) % 12) + 1;
  const year = Math.floor(e / 1461) - 4716 + Math.floor((12 + 2 - month) / 12);
  return { year, month, day };
}
/** @param {Date|string} input  date or ISO/'YYYY-MM-DD' string (interpreted in Africa/Addis_Ababa for instants) */
function toEthiopian(input) {
  let y, m, d;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) [y, m, d] = input.split('-').map(Number);
  else {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(input)).split('-').map(Number);
    [y, m, d] = parts;
  }
  const e = jdnToEthiopian(gregorianToJdn(y, m, d));
  return { ...e, monthName: MONTHS[e.month - 1] };
}
function fromEthiopian(year, month, day) {
  const jdn = EPOCH + 365 + 365 * (year - 1) + Math.floor(year / 4) + 30 * month + day - 31;
  return jdnToGregorian(jdn);
}
const formatEthiopian = (input) => { const e = toEthiopian(input); return `${e.monthName} ${e.day}, ${e.year} E.C.`; };
const ethiopianYear = (input) => toEthiopian(input).year;
module.exports = { toEthiopian, fromEthiopian, formatEthiopian, ethiopianYear, MONTHS };
