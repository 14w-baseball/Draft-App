export function abbreviateAvailability(text: string): string {
  if (!text) return '';
  const days: Record<string, string> = {
    'Monday': 'Mon',
    'Tuesday': 'Tue',
    'Wednesday': 'Wed',
    'Thursday': 'Thu',
    'Friday': 'Fri',
    'Saturday': 'Sat',
    'Sunday': 'Sun'
  };
  let result = text;
  Object.entries(days).forEach(([full, abbr]) => {
    result = result.replace(new RegExp(full, 'gi'), abbr);
  });
  return result;
}

export const getDivisionName = (div: string) => {
  const names: Record<string, string> = {
    'aa': 'AA',
    'aaa': 'AAA',
    'majors': 'Majors',
    'pony': 'Pony'
  };
  return names[div] || div.toUpperCase();
};