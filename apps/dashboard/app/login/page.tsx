import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import LoginForm from '../../components/LoginForm';
import { COOKIE, isAuthedCookie } from '../../lib/auth';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const jar = await cookies();
  if (isAuthedCookie(jar.get(COOKIE)?.value)) redirect('/');
  return <LoginForm />;
}
