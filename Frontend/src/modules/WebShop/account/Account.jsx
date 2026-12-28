import { Link } from "react-router-dom"
import { ChevronRight, LifeBuoy, LogOut, Receipt, User, Wallet } from "lucide-react"
import { signOut, useSession, useSignIn } from "../lib/session"
import { Button, Card, EmptyState } from "../components/ui"

/** The account tab of the phone navigation. */
export default function Account() {
  const { signedIn, user } = useSession()
  const signIn = useSignIn()
  if (!signedIn) {
    return <EmptyState icon={User} title="Sign in to QuickDrops India" text="Track orders, save addresses and pay faster." action={<Button onClick={signIn}>Sign in</Button>} />
  }
  const rows = [
    { to: "/order/orders", label: "My orders", icon: Receipt },
    { to: "/food/user/profile", label: "Profile & addresses", icon: User },
    { to: "/food/user/wallet", label: "Wallet", icon: Wallet },
    { to: "/support", label: "Help & support", icon: LifeBuoy },
  ]
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <Card className="flex items-center gap-4 p-5">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--ws-accent-soft)] text-xl font-bold text-[var(--ws-accent-ink)]">
          {(user?.name || "U").trim()[0]?.toUpperCase()}
        </span>
        <div>
          <p className="text-lg font-semibold">{user?.name || "QuickDrops India customer"}</p>
          {user?.phone && <p className="text-sm text-slate-500">{user.phone}</p>}
        </div>
      </Card>
      <Card className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map(({ to, label, icon: Icon }) => (
          <Link key={to} to={to} className="flex items-center gap-3 px-5 py-4 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">
            <Icon className="h-5 w-5 text-slate-500" /> <span className="flex-1">{label}</span> <ChevronRight className="h-4 w-4 text-slate-300" />
          </Link>
        ))}
      </Card>
      <Button variant="outline" className="w-full text-red-600" onClick={() => signOut()}><LogOut className="h-4 w-4" /> Sign out</Button>
    </div>
  )
}
