import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { X, ArrowRight, ArrowLeft, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n';
import { useAuth } from '@/hooks/useAuth';
import { requestTourAnchor } from '@/lib/coreNav';

interface TourStep {
  anchor: string; // data-tour value of the element to point at
  titleKey: string;
  descriptionKey: string;
  position?: 'top' | 'bottom' | 'left' | 'right';
}

const TOUR_STEPS: TourStep[] = [
  { anchor: 'dashboard', titleKey: 'tour.dashboardTitle', descriptionKey: 'tour.dashboardDesc', position: 'bottom' },
  { anchor: 'leads', titleKey: 'tour.leadsTitle', descriptionKey: 'tour.leadsDesc', position: 'right' },
  { anchor: 'pipeline', titleKey: 'tour.pipelineTitle', descriptionKey: 'tour.pipelineDesc', position: 'right' },
  { anchor: 'pa', titleKey: 'tour.aiTitle', descriptionKey: 'tour.aiDesc', position: 'right' },
  { anchor: 'settings', titleKey: 'tour.settingsTitle', descriptionKey: 'tour.settingsDesc', position: 'right' },
];

export function GuidedTour() {
  const [isActive, setIsActive] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const { t } = useI18n();
  const { profile } = useAuth();
  const location = useLocation();

  useEffect(() => {
    // Never start the tour on the onboarding page — the wizard already owns
    // the screen and stacking two modals blocks logout / navigation.
    if (location.pathname.includes('/onboarding')) return;
    // Wait until the user actually has a company set up.
    if (!profile?.company_id) return;
    const hasSeenTour = localStorage.getItem('guided_tour_completed');
    // The tour points at the desktop rail, and on a phone it covered the page.
    if (hasSeenTour || window.innerWidth < 768) return;
    let timer: ReturnType<typeof setTimeout>;
    // Wait for the starting-point picker to be closed rather than stacking on top of it.
    const start = () => {
      if (document.querySelector('[data-goal-picker]')) timer = setTimeout(start, 1000);
      else setIsActive(true);
    };
    timer = setTimeout(start, 2000);
    return () => clearTimeout(timer);
  }, [profile?.company_id, location.pathname]);

  useEffect(() => {
    if (!isActive) return;
    const step = TOUR_STEPS[currentStep];
    // The anchor may sit behind "More modules": ask the rail to show it, then
    // give it a few frames to render.
    requestTourAnchor(step.anchor);
    const highlight = ['ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-background', 'relative', 'z-50'];
    let el: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const place = () => {
      el = document.querySelector(`[data-tour="${step.anchor}"]`);
      if (!el) {
        if (++tries < 10) timer = setTimeout(place, 50);
        return;
      }
      const rect = el.getBoundingClientRect();
      el.classList.add(...highlight);

      let top = rect.bottom + 12;
      let left = rect.left;

      if (step.position === 'right') {
        top = rect.top;
        left = rect.right + 12;
      } else if (step.position === 'top') {
        top = rect.top - 200;
      }

      // Keep within viewport
      left = Math.min(left, window.innerWidth - 340);
      left = Math.max(left, 8);
      top = Math.min(top, window.innerHeight - 220);
      top = Math.max(top, 8);

      setPosition({ top, left });
    };
    place();
    return () => {
      if (timer) clearTimeout(timer);
      el?.classList.remove(...highlight);
    };
  }, [isActive, currentStep]);

  const completeTour = () => {
    setIsActive(false);
    localStorage.setItem('guided_tour_completed', 'true');
  };

  const nextStep = () => {
    if (currentStep < TOUR_STEPS.length - 1) {
      setCurrentStep(prev => prev + 1);
    } else {
      completeTour();
    }
  };

  const prevStep = () => {
    if (currentStep > 0) setCurrentStep(prev => prev - 1);
  };

  if (!isActive) return null;

  const step = TOUR_STEPS[currentStep];

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/60 z-40" onClick={completeTour} />

      {/* Tour card */}
      <Card
        className="fixed z-[60] w-80 shadow-xl border-primary/20 animate-in fade-in slide-in-from-bottom-2"
        style={{ top: position.top, left: position.left }}
      >
        <CardContent className="p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <span className="text-xs text-muted-foreground font-medium">
                {currentStep + 1} / {TOUR_STEPS.length}
              </span>
            </div>
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={completeTour}>
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>

          <h3 className="font-semibold text-sm mb-1">{t(step.titleKey)}</h3>
          <p className="text-xs text-muted-foreground leading-relaxed mb-3">{t(step.descriptionKey)}</p>

          <div className="flex items-center justify-between">
            <Button variant="ghost" size="sm" onClick={prevStep} disabled={currentStep === 0} className="h-7 text-xs">
              <ArrowLeft className="w-3 h-3 mr-1" /> {t('tour.back')}
            </Button>
            <Button size="sm" onClick={nextStep} className="h-7 text-xs">
              {currentStep === TOUR_STEPS.length - 1 ? t('tour.done') : t('tour.next')}
              {currentStep < TOUR_STEPS.length - 1 && <ArrowRight className="w-3 h-3 ml-1" />}
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
