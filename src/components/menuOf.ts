/** The menu a page belongs to: "/scripts/12" is in "scripts", "/agency/team/clients/1" in "agency/team". */
export const menuOf = (pathname: string) => {
  const [first = '', second = ''] = pathname.split('/').filter(Boolean);
  return first === 'agency' ? `${first}/${second}` : first;
};
