// Local calendar date as yyyy-mm-dd. toISOString() gives the UTC date, which in India is the
// previous day before 05:30 and the wrong day for "first of the month".
export const toLocalDateString = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// Local date `days` from today, as yyyy-mm-dd
export const localDateAfterDays = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  return toLocalDateString(d);
};
