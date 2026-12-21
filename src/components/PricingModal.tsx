import React, { useState } from 'react';
import { Check, Loader2, ShieldCheck, X } from 'lucide-react';
import {
  COACH_PLATFORM_FEE_PCT,
  FREE_MONTHLY_ANALYSIS_LIMIT,
  PLAYER_PRO_MONTHLY_USD,
  PLAYER_PRO_SEASON_USD,
} from '../data/coachesCatalog';
import type { PlanTier } from '../types/cricket';

interface PricingModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPlan: PlanTier;
  monthlyUsed: number;
  isSignedIn: boolean;
  onSelectPlan: (tier: PlanTier) => Promise<void> | void;
  onRequestSignIn: () => void;
}

export function PricingModal({
  isOpen,
  onClose,
  currentPlan,
  monthlyUsed,
  isSignedIn,
  onSelectPlan,
  onRequestSignIn,
}: PricingModalProps) {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'season'>('monthly');
  const [isUpdating, setIsUpdating] = useState(false);

  if (!isOpen) return null;

  const handleChooseTier = async (tier: PlanTier) => {
    setIsUpdating(true);
    try {
      await onSelectPlan(tier);
      onClose();
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pricing-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-3xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2
              id="pricing-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              PitchSide Lab Plans
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              Current month usage: {monthlyUsed}
              {currentPlan === 'free' ? ` / ${FREE_MONTHLY_ANALYSIS_LIMIT} free analyses` : ' analyses (Unlimited Pro)'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md"
            aria-label="Close pricing dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Billing cycle switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Self-service AI biomechanics subscription for players, plus transparent human coaching.
            </p>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  billingCycle === 'monthly'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('season')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  billingCycle === 'season'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Season Pass (Save 27%)
              </button>
            </div>
          </div>

          {/* Two Plan Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Free Club Tier */}
            <div
              className={`rounded-xl border p-5 flex flex-col justify-between space-y-5 ${
                currentPlan === 'free'
                  ? 'border-slate-900 dark:border-slate-400 bg-slate-50/50 dark:bg-slate-950/40'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Club Free
                  </h3>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {currentPlan === 'free' ? 'Current Plan' : 'Starter'}
                  </span>
                </div>

                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    $0
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">/ month</span>
                </div>

                <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>{FREE_MONTHLY_ANALYSIS_LIMIT} AI video biomechanics analyses per month</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>Client-side pose skeleton & angle protractors</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>Explore sample diagnostics & drill library</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>Book 1-on-1 or async reviews with verified coaches</span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={currentPlan === 'free' || isUpdating}
                onClick={() => void handleChooseTier('free')}
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {currentPlan === 'free' ? 'Active Plan' : 'Switch to Free'}
              </button>
            </div>

            {/* Player Pro Tier */}
            <div
              className={`rounded-xl border p-5 flex flex-col justify-between space-y-5 ${
                currentPlan === 'player_pro'
                  ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/20'
                  : 'border-emerald-600 dark:border-emerald-700 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Player Pro
                  </h3>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {currentPlan === 'player_pro' ? 'Current Plan' : 'Recommended'}
                  </span>
                </div>

                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    ${billingCycle === 'monthly' ? PLAYER_PRO_MONTHLY_USD : PLAYER_PRO_SEASON_USD}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {billingCycle === 'monthly' ? '/ month' : '/ year (12 months)'}
                  </span>
                </div>

                <ul className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>Unlimited monthly AI clip analyses & frame trims</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>Unlimited cloud Session Vault & progress trend tracking</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>Side-by-side clip compare & annotated PNG drill exports</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>1-click telemetry packaging when booking 1-on-1 coaches</span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={currentPlan === 'player_pro' || isUpdating}
                onClick={() => void handleChooseTier('player_pro')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50 transition-colors"
              >
                {isUpdating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {currentPlan === 'player_pro'
                    ? 'Player Pro Active'
                    : billingCycle === 'monthly'
                    ? `Activate Player Pro ($${PLAYER_PRO_MONTHLY_USD}/mo)`
                    : `Activate Season Pass ($${PLAYER_PRO_SEASON_USD}/yr)`}
                </span>
              </button>
            </div>
          </div>

          {/* Coach Partner Economics Footnote */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-900 dark:text-slate-200">
                  Coach Portal is free to list · {COACH_PLATFORM_FEE_PCT}% marketplace fee on paid bookings
                </p>
                <p className="mt-0.5">
                  Switch into Coach Portal from the sidebar to publish your rates and review player clips.
                  {!isSignedIn && ' Sign in with Google to save your subscription across devices.'}
                </p>
              </div>
            </div>
            {!isSignedIn && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestSignIn();
                }}
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
