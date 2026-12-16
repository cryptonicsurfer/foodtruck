"use client"

// Vem är inloggad, för sidomenyn och sidorna (C2, konto specs/c2-foodtruck.md). Inloggningen sker i konto: Caddy skickar
// en besökare utan session till konto:s inloggning, så appen har ingen inloggningssida. Användaren kommer ur
// serveråtgärden getCurrentUserWithRole(), som läser konto:s signerade rubriker (lib/anvandare.ts). Utloggningen är
// POST /_konto/logga-ut, som Caddy skickar till konto.
import { createContext, useContext, useEffect, useState, ReactNode } from "react"
import { getCurrentUserWithRole } from "@/app/actions"

interface User {
  id: string
  email: string
  first_name?: string
  last_name?: string
  role?: {
    name: string
  }
  isAdmin?: boolean
}

interface AuthContextType {
  user: User | null
  isLoading: boolean
  isAuthenticated: boolean
  isAdmin: boolean
  logout: () => void
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const result = await getCurrentUserWithRole()
        setUser(result.success && "data" in result && result.data ? result.data : null)
      } catch (error) {
        console.error("Auth check error:", error)
        setUser(null)
      } finally {
        setIsLoading(false)
      }
    }
    checkAuth()
  }, [])

  const logout = () => {
    const form = document.createElement("form")
    form.method = "post"
    form.action = "/_konto/logga-ut"
    document.body.appendChild(form)
    form.submit()
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        isAdmin: !!user?.isAdmin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return context
}
