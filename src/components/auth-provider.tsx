import { Suspense, lazy, useEffect, type ReactNode } from 'react'
import { DEV_WALLET, DYNAMIC_ENV, setAdapter } from '@/lib/auth/session'
import { devAdapter, restoreDevSession } from '@/lib/auth/dev-wallet'

// Puts the sign-in system beside the app: Dynamic.xyz when it is set up, else the local test wallet.
// Dynamic loads in its own chunk and does not wrap the app, so the landing page shows at once.
const DynamicAuth = lazy(() => import('@/lib/auth/dynamic-auth'))

/** The same splash as index.html, while the session starts. */
export function Boot() {
  return (
    <div className="boot">
      <img src="/launch-logo.svg" alt="" />
      <span>mimo</span>
    </div>
  )
}

function DevAuth() {
  useEffect(() => {
    setAdapter(devAdapter())
    void restoreDevSession()
  }, [])
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      {DYNAMIC_ENV ? (
        <Suspense fallback={null}>
          <DynamicAuth />
        </Suspense>
      ) : DEV_WALLET ? (
        <DevAuth />
      ) : null}
    </>
  )
}
