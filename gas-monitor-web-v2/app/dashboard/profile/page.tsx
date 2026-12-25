'use client';

import { useEffect, useState, FormEvent } from 'react';
import { AboutYouSection, HouseholdSection } from '@/components/profile/AboutYouSection';
import { useAuth } from '@/lib/auth-context';
import { VerifyPhone } from '@/components/dashboard/VerifyPhone';
import { vendorApi, VendorProfile, ApiRequestError } from '@/lib/api';
import { Input } from '@/components/motion/input';
import { Button } from '@/components/motion/button/base';
import { ImageUpload } from '@/components/vendor/ImageUpload';
import { PlanSection } from '@/components/vendor/PlanSection';
import { RiderDetailsSection } from '@/components/rider/RiderDetailsSection';
import { PayoutAccountSection } from '@/components/dashboard/PayoutAccountSection';
import { CompanyDetailsSection } from '@/components/company/CompanyDetailsSection';
import { ManagerBranchesSection } from '@/components/manager/ManagerBranchesSection';
import { StateCityFields } from '@/components/vendor/StateCityFields';
import { isValidRcNumber, RC_NUMBER_HINT } from '@/lib/rcNumber';
import { AlertCircle, Check } from 'lucide-react';

const STATUS_BADGE_CLASS: Record<string, string> = {
  APPROVED: 'bg-green-100/50 text-green-700',
  PENDING: 'bg-amber-100/50 text-amber-700',
  REJECTED: 'bg-red-100/50 text-red-700'
};

export default function ProfilePage() {
  const { user, updateProfile, refreshUser } = useAuth();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [vendorProfile, setVendorProfile] = useState<VendorProfile | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [vendorState, setVendorState] = useState('');
  const [vendorCity, setVendorCity] = useState('');
  const [businessPhone, setBusinessPhone] = useState('');
  const [rcNumber, setRcNumber] = useState('');
  const [bio, setBio] = useState('');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  // Set only when the logo changed this session: the uploaded key, sent on save.
  const [logoKey, setLogoKey] = useState<string | undefined>(undefined);
  const [savingBusiness, setSavingBusiness] = useState(false);
  const [businessSaved, setBusinessSaved] = useState(false);
  const [businessError, setBusinessError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setPhone(user.phone ?? '');
  }, [user]);

  useEffect(() => {
    if (user?.role !== 'VENDOR') return;
    vendorApi
      .getProfile()
      .then((profile) => {
        setVendorProfile(profile);
        setBusinessName(profile.businessName);
        setBusinessAddress(profile.businessAddress);
        setVendorState(profile.state ?? '');
        setVendorCity(profile.city ?? '');
        setBusinessPhone(profile.phone);
        setRcNumber(profile.rcNumber ?? '');
        setBio(profile.bio ?? '');
        setLogoUrl(profile.logoUrl ?? null);
      })
      .catch(() => {});
  }, [user?.role]);

  async function handleProfileSubmit(e: FormEvent) {
    e.preventDefault();
    setProfileError(null);
    setSavingProfile(true);
    setProfileSaved(false);
    try {
      await updateProfile({ name, phone: phone || null });
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 3000);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleBusinessSubmit(e: FormEvent) {
    e.preventDefault();
    setBusinessError(null);
    if (!vendorState || !vendorCity.trim()) {
      setBusinessError('Choose the state and city you trade from.');
      return;
    }
    if (rcNumber.trim() && !isValidRcNumber(rcNumber)) {
      setBusinessError('Enter a valid RC number, e.g. RC1234567.');
      return;
    }
    setSavingBusiness(true);
    setBusinessSaved(false);
    try {
      const updated = await vendorApi.updateProfile({
        businessName,
        businessAddress,
        state: vendorState,
        city: vendorCity.trim(),
        phone: businessPhone,
        ...(rcNumber.trim() ? { rcNumber: rcNumber.trim() } : {}),
        bio: bio || null,
        ...(logoKey ? { logoKey } : {})
      });
      setVendorProfile(updated);
      setRcNumber(updated.rcNumber ?? '');
      setLogoKey(undefined);
      setBusinessSaved(true);
      setTimeout(() => setBusinessSaved(false), 3000);
    } catch (err) {
      setBusinessError(err instanceof ApiRequestError ? err.message : 'Could not save your business profile.');
    } finally {
      setSavingBusiness(false);
    }
  }

  if (!user) return null;
  const avatarSrc = avatarPreview ?? user.avatarUrl ?? null;

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Profile Section */}
      <div className="rounded-2xl bg-card border border-border p-6 md:p-8">
        <h2 className="text-xl font-semibold text-foreground mb-2">Profile</h2>
        <p className="text-sm text-muted-foreground mb-6">Your picture, name and phone number.</p>

        <div className="mb-6 flex items-center gap-4">
          <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-full border border-primary/25 bg-primary/10 grid place-items-center">
            {avatarSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarSrc} alt="Your profile picture" className="h-full w-full object-cover" />
            ) : (
              <span className="text-2xl font-bold text-primary">
                {user.name.split(' ').filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?'}
              </span>
            )}
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <ImageUpload
                kind="avatar"
                label={user.avatarUrl ? 'Change photo' : 'Upload photo'}
                disabled={savingAvatar}
                onUploaded={async ({ key, previewUrl }) => {
                  setAvatarError(null);
                  setAvatarPreview(previewUrl);
                  setSavingAvatar(true);
                  try {
                    await updateProfile({ avatarKey: key });
                  } catch (err) {
                    setAvatarPreview(null);
                    setAvatarError(err instanceof Error ? err.message : 'Could not save your photo.');
                  } finally {
                    setSavingAvatar(false);
                  }
                }}
                onError={setAvatarError}
              />
              {(user.avatarUrl || avatarPreview) && (
                <button
                  type="button"
                  disabled={savingAvatar}
                  className="text-sm font-medium text-destructive hover:text-destructive/80 disabled:opacity-60"
                  onClick={async () => {
                    setAvatarError(null);
                    setSavingAvatar(true);
                    try {
                      await updateProfile({ avatarKey: null });
                      setAvatarPreview(null);
                    } catch (err) {
                      setAvatarError(err instanceof Error ? err.message : 'Could not remove your photo.');
                    } finally {
                      setSavingAvatar(false);
                    }
                  }}
                >
                  Remove
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">JPG, PNG or WebP, up to 5 MB. Shown on your account.</p>
            {avatarError && (
              <p className="text-xs text-destructive" role="alert">
                {avatarError}
              </p>
            )}
          </div>
        </div>

        <form onSubmit={handleProfileSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Full name"
              id="name"
              type="text"
              value={name}
              onChange={setName}
              error={false}
              required
              classNames={{ root: 'w-full' }}
            />
            <Input
              label="Phone number"
              id="phone"
              type="tel"
              value={phone}
              onChange={setPhone}
              error={false}
              placeholder="Optional"
              classNames={{ root: 'w-full' }}
            />
            <VerifyPhone user={user} phone={phone} onVerified={() => void refreshUser()} />
          </div>

          <div>
            <Input
              label="Email address"
              id="email"
              type="email"
              value={user.email}
              disabled
              error={false}
              classNames={{ root: 'w-full' }}
            />
            <p className="text-xs text-muted-foreground mt-2">
              Contact support to change your email address.
            </p>
          </div>

          {profileError && (
            <div
              className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm text-destructive flex items-start gap-2"
              role="alert"
            >
              <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <div>{profileError}</div>
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={savingProfile}
            >
              {savingProfile ? 'Saving…' : 'Save profile'}
            </Button>
            {profileSaved && (
              <span className="flex items-center gap-2 text-xs text-green-700 font-medium">
                <Check className="h-4 w-4" />
                Saved
              </span>
            )}
          </div>
        </form>

        {/* Account Info */}
        <div className="mt-8 pt-6 border-t border-border">
          <dl className="space-y-3">
            <div className="flex justify-between items-start">
              <dt className="text-sm font-medium text-muted-foreground">Account type</dt>
              <dd className="text-sm font-medium text-foreground">
                {user.role === 'VENDOR'
                  ? 'Vendor'
                  : user.role === 'RIDER'
                    ? 'Rider'
                    : user.role === 'LOGISTICS_COMPANY'
                      ? 'Logistics company'
                      : user.role === 'BRANCH_MANAGER'
                        ? 'Business staff'
                        : 'Consumer'}
              </dd>
            </div>
            <div className="flex justify-between items-start">
              <dt className="text-sm font-medium text-muted-foreground">Member since</dt>
              <dd className="text-sm font-medium text-foreground">
                {new Date(user.createdAt).toLocaleDateString()}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Data framework §4: optional, what the customer tells us. */}
      {user.role === 'CONSUMER' && (
        <>
          <AboutYouSection />
          <HouseholdSection />
        </>
      )}

      {/* Business Profile Section (Vendors Only) */}
      {user.role === 'VENDOR' && (
        <div className="rounded-2xl bg-card border border-border p-6 md:p-8">
          <h2 className="text-xl font-semibold text-foreground mb-2">Business profile</h2>
          <p className="text-sm text-muted-foreground mb-6">Shown to consumers browsing the marketplace.</p>

          <form onSubmit={handleBusinessSubmit} noValidate className="space-y-4">
            {/* Logo Upload */}
            <div className="flex items-start gap-4">
              <div
                className="w-16 h-16 rounded-lg flex items-center justify-center text-sm font-semibold flex-shrink-0 bg-primary/10 text-primary"
                aria-hidden="true"
              >
                {logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logoUrl}
                    alt=""
                    className="w-full h-full object-cover rounded-lg"
                  />
                ) : (
                  businessName.slice(0, 2).toUpperCase() || 'BZ'
                )}
              </div>
              <div>
                <ImageUpload
                  kind="logo"
                  label="Change logo"
                  onUploaded={async ({ key, previewUrl }) => {
                    setBusinessError(null);
                    setLogoUrl(previewUrl);
                    try {
                      // Save straight away so the logo doesn't depend on the form's Save button.
                      const updated = await vendorApi.updateProfile({ logoKey: key });
                      setVendorProfile(updated);
                      setLogoKey(undefined);
                      setBusinessSaved(true);
                      setTimeout(() => setBusinessSaved(false), 3000);
                    } catch (err) {
                      setLogoKey(key);
                      setBusinessError(err instanceof ApiRequestError ? err.message : 'Could not save your logo.');
                    }
                  }}
                  onError={setBusinessError}
                />
                <p className={`mt-1.5 text-xs ${logoKey ? 'text-green-700 font-medium' : 'text-muted-foreground'}`}>
                  {logoKey
                    ? 'Logo uploaded but not saved yet. Press Save to apply it.'
                    : 'JPG, PNG or WebP, up to 5 MB. Saved as soon as it uploads.'}
                </p>
              </div>
            </div>

            <Input
              label="Business name"
              id="businessName"
              type="text"
              value={businessName}
              onChange={setBusinessName}
              error={false}
              required
              classNames={{ root: 'w-full' }}
            />

            <Input
              label="Business address"
              id="businessAddress"
              type="text"
              value={businessAddress}
              onChange={setBusinessAddress}
              error={false}
              required
              classNames={{ root: 'w-full' }}
            />

            {/* Mounted once the profile loads so a saved "Other" city opens as typed text. */}
            {vendorProfile && (
              <StateCityFields
                state={vendorState}
                city={vendorCity}
                onStateChange={setVendorState}
                onCityChange={setVendorCity}
                required
                disabled={savingBusiness}
              />
            )}

            <Input
              label="Business phone"
              id="businessPhone"
              type="tel"
              value={businessPhone}
              onChange={setBusinessPhone}
              error={false}
              required
              classNames={{ root: 'w-full' }}
            />

            <div>
              <Input
                label="RC number"
                id="rcNumber"
                type="text"
                value={rcNumber}
                onChange={setRcNumber}
                error={false}
                placeholder="RC1234567"
                classNames={{ root: 'w-full' }}
              />
              <p className="text-xs text-muted-foreground mt-1">
                {vendorProfile?.rcNumber
                  ? RC_NUMBER_HINT
                  : `Required before we can approve your account. ${RC_NUMBER_HINT}`}
              </p>
            </div>

            <div>
              <label htmlFor="bio" className="block text-sm font-medium text-foreground mb-2">
                About your business
              </label>
              <textarea
                id="bio"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={500}
                rows={3}
                placeholder="A short description consumers will see on your listings"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground placeholder-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-transparent transition-colors resize-vertical"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {bio.length}/500 characters
              </p>
            </div>

            {vendorProfile && (
              <div>
                <label className="block text-sm font-medium text-foreground mb-2">
                  Approval status
                </label>
                <span className={`inline-block px-3 py-1 rounded-full text-xs font-medium ${STATUS_BADGE_CLASS[vendorProfile.status] ?? 'bg-muted text-muted-foreground'}`}>
                  {vendorProfile.status}
                </span>
              </div>
            )}

            {businessError && (
              <div
                className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm text-destructive flex items-start gap-2"
                role="alert"
              >
                <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div>{businessError}</div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-2">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={savingBusiness}
              >
                {savingBusiness ? 'Saving…' : 'Save business profile'}
              </Button>
              {businessSaved && (
                <span className="flex items-center gap-2 text-xs text-green-700 font-medium">
                  <Check className="h-4 w-4" />
                  Saved
                </span>
              )}
            </div>
          </form>
        </div>
      )}

      {/* Rider details (Riders only) */}
      {user.role === 'RIDER' && <RiderDetailsSection />}

      {/* Payout account (Vendors, riders and logistics companies) */}
      {(user.role === 'VENDOR' || user.role === 'RIDER' || user.role === 'LOGISTICS_COMPANY') && <PayoutAccountSection />}

      {/* Company details (Logistics companies only) */}
      {user.role === 'LOGISTICS_COMPANY' && <CompanyDetailsSection />}

      {/* Branches (Branch managers only) */}
      {user.role === 'BRANCH_MANAGER' && <ManagerBranchesSection />}

      {/* Partner plan (Vendors only, once the profile exists) */}
      {user.role === 'VENDOR' && vendorProfile && (
        <PlanSection profile={vendorProfile} onUpdated={setVendorProfile} />
      )}
    </div>
  );
}
