import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Dashboard from '../components/Dashboard';
import { COOKIE, isAuthedCookie } from '../lib/auth';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const jar = await cookies();
  if (!isAuthedCookie(jar.get(COOKIE)?.value)) redirect('/login');
  return <Dashboard />;
}
