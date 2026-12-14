import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, Switch, Image, ActivityIndicator,
} from 'react-native';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { vendorApi, type AccessoryCategory, type Branch, type GasListing } from '@/lib/api';
import { pickVendorImage } from '@/lib/pickVendorImage';

const C = {
  bg: '#EDF7ED',
  card: '#FFFFFF',
  surface: '#F5FBF5',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  dim: '#AECAAE',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  red: '#D32F2F',
};

export const ACCESSORY_CATEGORY_LABEL: Record<AccessoryCategory, string> = {
  CYLINDER: 'Cylinders',
  REGULATOR: 'Regulators',
  HOSE: 'Hoses and pipes',
  BURNER: 'Burners and stoves',
  COOKER: 'Cookers',
  VALVE: 'Valves and fittings',
  SAFETY: 'Safety',
  OTHER: 'Other',
};
const CATEGORIES = Object.keys(ACCESSORY_CATEGORY_LABEL) as AccessoryCategory[];
/** Mirrors MAX_GALLERY / MAX_SPECS in gas-monitor-backend/src/lib/accessories.ts. */
const MAX_EXTRA_PHOTOS = 5;
const MAX_SPECS = 12;

interface Photo { key: string; uri: string }

/**
 * Add or edit an accessory: fixed price, optional stock count, brand, description, up to 6
 * photos and a list of details. Mirrors the website's components/vendor/AccessoryForm.tsx.
 */
export function AccessoryForm({
  branches,
  existing,
  copies = 0,
  onSaved,
  onCancel,
}: {
  branches: Branch[];
  existing?: GasListing | null;
  /** On an edit: how many other branches sell the same product (copies). */
  copies?: number;
  /** Every listing saved (a new product at several branches comes back as several copies). */
  onSaved: (listings: GasListing[], copiesUpdated: boolean) => void;
  onCancel: () => void;
}) {
  // A new accessory can go to several branches at once (one copy each); an edit moves one copy.
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [everywhere, setEverywhere] = useState(false);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [category, setCategory] = useState<AccessoryCategory>(existing?.accessoryCategory ?? 'REGULATOR');
  const [brand, setBrand] = useState(existing?.brand ?? '');
  const [price, setPrice] = useState(existing?.price != null ? String(existing.price) : '');
  const [countStock, setCountStock] = useState(existing ? existing.stockQty != null : true);
  const [stock, setStock] = useState(existing?.stockQty != null ? String(existing.stockQty) : '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [branchId, setBranchId] = useState(existing?.branchId ?? '');
  const [main, setMain] = useState<Photo | null>(existing?.imageUrl ? { key: '', uri: existing.imageUrl } : null);
  const [extras, setExtras] = useState<Photo[]>(
    (existing?.imageKeys ?? []).map((key, i) => ({ key, uri: existing?.imageUrls?.[i] ?? '' })),
  );
  const [specs, setSpecs] = useState<{ label: string; value: string }[]>(existing?.specs ?? []);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function addPhoto() {
    setUploading(true);
    try {
      const picked = await pickVendorImage('listing');
      if (!picked) return;
      const photo = { key: picked.key, uri: picked.previewUri };
      if (main) setExtras((all) => [...all, photo]);
      else setMain(photo);
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setError('');
    const priceNum = Number(price);
    if (title.trim().length < 2) return setError('Give the product a name.');
    if (!(priceNum > 0)) return setError('Enter a price.');
    const stockNum = countStock ? Number(stock) : null;
    if (countStock && (stock.trim() === '' || !Number.isInteger(stockNum) || (stockNum ?? -1) < 0)) {
      return setError('Enter how many you have in stock (0 or more).');
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        accessoryCategory: category,
        brand: brand.trim(),
        price: priceNum,
        stockQty: stockNum,
        description: description.trim(),
        specs: specs.map((x) => ({ label: x.label.trim(), value: x.value.trim() })).filter((x) => x.label && x.value),
        imageKeys: extras.map((p) => p.key),
        ...(main?.key ? { imageKey: main.key } : main ? {} : { imageKey: null }),
        ...(existing ? (branchId ? { branchId } : {}) : branchIds.length ? { branchIds } : {}),
      };
      if (!existing && branches.length > 1 && branchIds.length === 0) {
        setError('Choose at least one branch.');
        return;
      }
      const applyToCopies = !!existing && copies > 0 && everywhere;
      const saved = existing
        ? [await vendorApi.updateAccessory(existing.id, { ...payload, ...(applyToCopies ? { applyToCopies: true } : {}) })]
        : await vendorApi.createAccessory(payload);
      onSaved(saved, applyToCopies);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the accessory.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {!existing && branches.length > 1 && (
        <View style={s.field}>
          <Text style={s.label}>Sell at</Text>
          <Text style={{ color: C.dim, fontSize: 12 }}>Each branch gets its own copy, so stock and price can differ.</Text>
          <View style={s.chips}>
            {branches.map((b) => {
              const on = branchIds.includes(b.id);
              return (
                <TouchableOpacity
                  key={b.id}
                  style={[s.chip, on && s.chipOn]}
                  onPress={() => setBranchIds(on ? branchIds.filter((x) => x !== b.id) : [...branchIds, b.id])}
                  activeOpacity={0.8}
                >
                  <Text style={[s.chipText, on && s.chipTextOn]}>{on ? '✓ ' : ''}{b.name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}
      {existing && copies > 0 && (
        <View style={[s.field, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
          <Text style={{ flex: 1, fontSize: 13, color: C.text }}>
            Also apply changes at the other {copies === 1 ? 'branch' : `${copies} branches`} selling this product (their stock stays as it is)
          </Text>
          <Switch value={everywhere} onValueChange={setEverywhere} trackColor={{ true: C.accent, false: C.border }} />
        </View>
      )}
      {existing && branches.length > 1 && (
        <View style={s.field}>
          <Text style={s.label}>Branch</Text>
          <View style={s.chips}>
            {branches.map((b) => {
              const on = (branchId || branches.find((x) => x.isMain)?.id) === b.id;
              return (
                <TouchableOpacity key={b.id} style={[s.chip, on && s.chipOn]} onPress={() => setBranchId(b.id)} activeOpacity={0.8}>
                  <Text style={[s.chipText, on && s.chipTextOn]}>{b.name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}

      <View style={s.field}>
        <Text style={s.label}>Product name</Text>
        <TextInput style={s.input} value={title} onChangeText={setTitle} maxLength={100} placeholder="e.g. 12.5 kg gas cylinder" placeholderTextColor={C.dim} />
      </View>

      <View style={s.field}>
        <Text style={s.label}>Category</Text>
        <View style={s.chips}>
          {CATEGORIES.map((c) => (
            <TouchableOpacity key={c} style={[s.chip, category === c && s.chipOn]} onPress={() => setCategory(c)} activeOpacity={0.8}>
              <Text style={[s.chipText, category === c && s.chipTextOn]}>{ACCESSORY_CATEGORY_LABEL[c]}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={s.field}>
        <Text style={s.label}>Brand (optional)</Text>
        <TextInput style={s.input} value={brand} onChangeText={setBrand} maxLength={60} placeholderTextColor={C.dim} />
      </View>

      <View style={s.row}>
        <View style={[s.field, { flex: 1 }]}>
          <Text style={s.label}>Price each (₦)</Text>
          <TextInput style={s.input} value={price} onChangeText={setPrice} keyboardType="number-pad" placeholder="0" placeholderTextColor={C.dim} />
        </View>
        <View style={[s.field, { flex: 1 }]}>
          <Text style={s.label}>In stock</Text>
          <TextInput
            style={[s.input, !countStock && { opacity: 0.5 }]}
            value={countStock ? stock : ''}
            editable={countStock}
            onChangeText={setStock}
            keyboardType="number-pad"
            placeholder={countStock ? 'How many' : 'Not counted'}
            placeholderTextColor={C.dim}
          />
        </View>
      </View>
      <View style={s.switchRow}>
        <Text style={s.switchLabel}>Count stock</Text>
        <Switch value={countStock} onValueChange={setCountStock} trackColor={{ true: C.accent, false: C.border }} />
      </View>

      <View style={s.field}>
        <Text style={s.label}>Description (optional)</Text>
        <TextInput style={[s.input, { minHeight: 90, textAlignVertical: 'top' }]} value={description} onChangeText={setDescription} multiline maxLength={2000} placeholderTextColor={C.dim} />
      </View>

      <View style={s.field}>
        <Text style={s.label}>Photos</Text>
        <View style={s.photos}>
          {main && (
            <View>
              <Image source={{ uri: main.uri }} style={[s.photo, { borderColor: C.accent, borderWidth: 2 }]} />
              <TouchableOpacity style={s.remove} onPress={() => setMain(null)} accessibilityLabel="Remove main photo">
                <IconSymbol name="xmark.circle.fill" size={20} color={C.red} />
              </TouchableOpacity>
            </View>
          )}
          {extras.map((p, i) => (
            <View key={p.key || i}>
              {p.uri ? <Image source={{ uri: p.uri }} style={s.photo} /> : <View style={[s.photo, { backgroundColor: C.surface }]} />}
              <TouchableOpacity style={s.remove} onPress={() => setExtras((all) => all.filter((_, j) => j !== i))} accessibilityLabel={`Remove photo ${i + 2}`}>
                <IconSymbol name="xmark.circle.fill" size={20} color={C.red} />
              </TouchableOpacity>
            </View>
          ))}
          {(!main || extras.length < MAX_EXTRA_PHOTOS) && (
            <TouchableOpacity style={[s.photo, s.addPhoto]} onPress={addPhoto} disabled={uploading} activeOpacity={0.8} accessibilityLabel="Add photo">
              {uploading ? <ActivityIndicator color={C.accent} /> : <IconSymbol name="plus" size={22} color={C.accent} />}
            </TouchableOpacity>
          )}
        </View>
        <Text style={s.hint}>The first photo is the one customers see. Up to 6 in all.</Text>
      </View>

      <View style={s.field}>
        <Text style={s.label}>Details (optional)</Text>
        {specs.map((sp, i) => (
          <View key={i} style={[s.row, { alignItems: 'center' }]}>
            <TextInput
              style={[s.input, { flex: 1 }]}
              value={sp.label}
              placeholder="e.g. Weight"
              placeholderTextColor={C.dim}
              maxLength={40}
              onChangeText={(t) => setSpecs((all) => all.map((x, j) => (j === i ? { ...x, label: t } : x)))}
            />
            <TextInput
              style={[s.input, { flex: 1.4 }]}
              value={sp.value}
              placeholder="e.g. 14 kg empty"
              placeholderTextColor={C.dim}
              maxLength={120}
              onChangeText={(t) => setSpecs((all) => all.map((x, j) => (j === i ? { ...x, value: t } : x)))}
            />
            <TouchableOpacity onPress={() => setSpecs((all) => all.filter((_, j) => j !== i))} accessibilityLabel={`Remove detail ${i + 1}`}>
              <IconSymbol name="xmark.circle.fill" size={20} color={C.dim} />
            </TouchableOpacity>
          </View>
        ))}
        {specs.length < MAX_SPECS && (
          <TouchableOpacity onPress={() => setSpecs((all) => [...all, { label: '', value: '' }])} activeOpacity={0.7}>
            <Text style={s.link}>+ Add a detail</Text>
          </TouchableOpacity>
        )}
      </View>

      {!!error && <View style={s.errBox}><Text style={s.errText}>{error}</Text></View>}

      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={onCancel} activeOpacity={0.8}>
          <Text style={[s.btnText, { color: C.muted }]}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.btnPrimary, (saving || uploading) && { opacity: 0.7 }]} onPress={save} disabled={saving || uploading} activeOpacity={0.85}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={[s.btnText, { color: '#fff' }]}>{existing ? 'Save changes' : 'Add accessory'}</Text>}
        </TouchableOpacity>
      </View>
      <View style={{ height: 32 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { paddingHorizontal: 20, gap: 14, paddingTop: 4 },
  field: { gap: 6 },
  label: { color: C.text, fontSize: 13, fontWeight: '600' },
  hint: { color: C.muted, fontSize: 12 },
  input: {
    backgroundColor: C.card, borderWidth: 1.5, borderColor: C.border, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12, color: C.text, fontSize: 15,
  },
  row: { flexDirection: 'row', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  chipText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: C.accent },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: -6 },
  switchLabel: { color: C.muted, fontSize: 13 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photo: { width: 84, height: 66, borderRadius: 10 },
  addPhoto: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentLight },
  remove: { position: 'absolute', top: -8, right: -8, backgroundColor: C.card, borderRadius: 10 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  errBox: { backgroundColor: '#FDECEC', borderRadius: 12, padding: 12 },
  errText: { color: C.red, fontSize: 13 },
  btn: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: C.accent },
  btnGhost: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border },
  btnText: { fontSize: 15, fontWeight: '700' },
});
