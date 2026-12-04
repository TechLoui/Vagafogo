import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import {
  agencySlugFromPath,
  currentAffiliateContextToken,
  prepareAffiliateReferral,
  subscribeAffiliateReferral,
} from './affiliateReferral';

const noReferral = () => undefined;

/** A referral affects the contact surface only while its booking form is open. */
export function useReferralBooking() {
  const { pathname, search, key } = useLocation();
  const slug = agencySlugFromPath(pathname);
  const isBookingForm = /^\/reservar\/?$/i.test(pathname) || slug !== null;
  const requestKey = `${key}:${pathname}${search}`;
  const [resolvedKey, setResolvedKey] = useState<string>();
  const hasReferralHint = slug !== null || /^[A-Za-z0-9_-]{43}$/.test(new URLSearchParams(search).get('ref')?.trim() ?? '');
  const contextToken = useSyncExternalStore(subscribeAffiliateReferral, currentAffiliateContextToken, noReferral);

  useEffect(() => {
    if (!isBookingForm) return;
    let active = true;
    // BookingSection/AgencyReferral own validation errors and retry controls.
    void prepareAffiliateReferral().catch(() => {}).finally(() => { if (active) setResolvedKey(requestKey); });
    return () => { active = false; };
  }, [isBookingForm, requestKey]);

  return isBookingForm && (Boolean(contextToken) || (hasReferralHint && resolvedKey !== requestKey));
}
