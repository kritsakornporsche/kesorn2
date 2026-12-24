// The page each role lands on (same as the sign-in redirect in app/api/auth/login). Used by the page layouts to send
// an account that may not see a page to its own home instead.
export function roleHome(role: string | null | undefined, subRole?: string | null): string {
  if (role === 'owner' || role === 'manager') return '/owner';
  if (role === 'tenant') return '/tenant';
  if (role === 'keeper') return subRole === 'maid' ? '/keeper/maid' : subRole === 'technician' ? '/keeper/technician' : '/keeper';
  if (role === 'researcher' || subRole === 'researcher2') return '/researcher';
  if (role === 'guest') return '/guest';
  return '/explore';
}
