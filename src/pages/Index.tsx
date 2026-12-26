import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { Navbar } from '@/components/landing/Navbar';
import { Hero } from '@/components/landing/Hero';
import { IntegrationsStrip } from '@/components/landing/IntegrationsStrip';
import { useAuth } from '@/hooks/useAuth';
import { isLocale } from '@/lib/i18n';
import { takePostLoginRedirect } from '@/lib/postLoginRedirect';

// Lazy-load below-the-fold sections
const Features = lazy(() => import('@/components/landing/Features').then(m => ({ default: m.Features })));
const ConnectedBusiness = lazy(() => import('@/components/landing/ConnectedBusiness').then(m => ({ default: m.ConnectedBusiness })));
const Industries = lazy(() => import('@/components/landing/Industries').then(m => ({ default: m.Industries })));
const DashboardPreview = lazy(() => import('@/components/landing/DashboardPreview').then(m => ({ default: m.DashboardPreview })));
const Testimonials = lazy(() => import('@/components/landing/Testimonials').then(m => ({ default: m.Testimonials })));
const Pricing = lazy(() => import('@/components/landing/Pricing').then(m => ({ default: m.Pricing })));
const FAQ = lazy(() => import('@/components/landing/FAQ').then(m => ({ default: m.FAQ })));
const Footer = lazy(() => import('@/components/landing/Footer').then(m => ({ default: m.Footer })));
const ContactFormPopup = lazy(() => import('@/components/landing/ContactFormPopup').then(m => ({ default: m.ContactFormPopup })));
const PhonePopup = lazy(() => import('@/components/landing/PhonePopup').then(m => ({ default: m.PhonePopup })));

/**
 * The sections load after the browser has looked for the #section in the URL,
 * so a link such as /da#pricing would stay at the top. Rendered last inside
 * their Suspense boundary, this mounts only once they all exist.
 */
function ScrollToHash() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    // Leave the page alone if the visitor has already scrolled.
    if (id && window.scrollY === 0) document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}

const Index = () => {
  const { isAuthenticated, isLoading } = useAuth();
  const params = useParams();
  const locale = isLocale(params.locale) ? params.locale : 'en';

  // Supabase may return a Google sign-in to the site root; finish it on the
  // page the user originally asked for (read once per mount).
  const [target] = useState(() => takePostLoginRedirect(`/${locale}/app/dashboard`));

  if (!isLoading && isAuthenticated) {
    return <Navigate to={target} replace />;
  }

  return (
    <div className="light landing-theme min-h-screen bg-background text-foreground">
      <Navbar />
      <main>
        <Hero />
        <IntegrationsStrip />
        <Suspense fallback={null}>
          <section id="features">
            <Features />
          </section>
          <Industries />
          <ConnectedBusiness />
          <DashboardPreview />
          <Testimonials />
          <section id="pricing">
            <Pricing />
          </section>
          <FAQ />
          <ScrollToHash />
        </Suspense>
      </main>
      <Suspense fallback={null}>
        <Footer />
        <ContactFormPopup />
        <PhonePopup />
      </Suspense>
    </div>
  );
};

export default Index;
