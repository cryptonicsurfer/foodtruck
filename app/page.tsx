"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/lib/auth-context"

export default function Home() {
  const { isAuthenticated, isLoading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!isLoading) {
      // konto has already logged the visitor in (Caddy forward_auth). Without a user the session has ended or the role
      // is missing: a reload goes through konto again.
      if (isAuthenticated) router.push("/dashboard")
    }
  }, [isAuthenticated, isLoading, router])

  // Simple loading state while checking authentication
  if (!isLoading && !isAuthenticated) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-lg">Ej inloggad. Ladda om sidan för att logga in.</div>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-lg">Loading...</div>
      </div>
    )
  }

  return null
}