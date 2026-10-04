import type { ReactNode } from 'react';

// The sign-in page is a client component, so its title is set here (a server layout may export metadata).
export const metadata = { title: 'Sign in' };

export default function LoginLayout({ children }: { children: ReactNode }) { return children; }
