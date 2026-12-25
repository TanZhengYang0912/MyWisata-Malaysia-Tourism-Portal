"use client";
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'next/navigation';
import { CustomerPageShell, CustomerPageTitle } from '@/components/customer/customer-page-shell';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
export default function GuestOrderAccessPage() {
  const router = useRouter();
  const {t} = useTranslation("customer");
  const [failed,setFailed] = useState(false);
  const [linkFailed,setLinkFailed] = useState(false);
  const [orderId,setOrderId] = useState('');
  const [email,setEmail] = useState('');
  const [message,setMessage] = useState('');
  const [sending,setSending] = useState(false);
  const accessAttemptRef = useRef<Promise<string> | null>(null);
  useEffect(() => {
    let active = true;
    const openLink = () => {
      let attempt = accessAttemptRef.current;
      const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
      window.history.replaceState(null,'',window.location.pathname);
      if (token) {
        queueMicrotask(() => { if (active) { setFailed(false); setLinkFailed(false); setMessage(''); } });
        // Exchange responses set the same HttpOnly cookie. Serialize the whole
        // response, so an older exchange cannot overwrite a newer session.
        const previous = attempt;
        attempt = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() => fetch('/api/guest/orders/access',{ method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}) }))
          .then(async response => { if (!response.ok) throw new Error(); return response.json(); })
          .then(body => String(body.data.orderId));
        accessAttemptRef.current = attempt;
      } else if (!attempt) {
        queueMicrotask(() => { if (active) setFailed(true); });
        return;
      }
      // New fragments can arrive on an already-mounted recovery page. Only the
      // latest exchange may redirect; StrictMode reuses the same pending attempt.
      void attempt.then(orderId => {
        if (active && accessAttemptRef.current === attempt) router.replace(`/customer/orders/${orderId}`);
      }).catch(() => { if (active && accessAttemptRef.current === attempt) { setLinkFailed(true); setFailed(true); } });
    };
    openLink();
    window.addEventListener('hashchange', openLink);
    return () => { active = false; window.removeEventListener('hashchange', openLink); };
  },[router]);
  async function recover(event:React.FormEvent) {
    event.preventDefault();setSending(true);setLinkFailed(false);
    try {
      const response=await fetch('/api/guest/orders/recover',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...(orderId.trim() ? { orderReference: orderId.trim() } : {}),email})});
      setMessage(response.ok ? t("guestCheckout.requested") : t("guestCheckout.requestFailed"));
    } catch {setMessage(t("guestCheckout.requestFailed"));}
    finally {setSending(false);}
  }
  return <>
    <CustomerPageTitle eyebrow={t("accountGroups.paymentsVerification")} title={t("guestCheckout.accessTitle")} />
    <CustomerPageShell><div className="max-w-lg text-foreground">
    {!failed ? <p>{t("guestCheckout.opening")}</p> : <form onSubmit={recover} className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6">
      {linkFailed && <p role="alert" className="text-sm text-destructive">{t("guestCheckout.linkFailed")}</p>}
      <p className="text-sm text-muted-foreground">{t("guestCheckout.recoveryHint")}</p>
      <label className="block text-sm">{t("guestCheckout.orderNumber")}<Input className="mt-2" value={orderId} onChange={event=>setOrderId(event.target.value)} /></label>
      <label className="block text-sm">{t("guestCheckout.email")}<Input className="mt-2" required type="email" autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)} /></label>
      <div className="flex justify-center sm:justify-start">
        <Button type="submit" disabled={sending}>{t("guestCheckout.emailLink")}</Button>
      </div>
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    </form>}
    </div></CustomerPageShell>
  </>;
}
