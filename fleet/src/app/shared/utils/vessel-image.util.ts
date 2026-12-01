/**
 * Vessel imagery is bundled with the Angular app. The gateway can return an
 * outdated URL (or no URL), so display components must never assume that a
 * non-empty API image field points to a working photo.
 *
 * BAHTERA ZAMRUD and MV GEMIA have approved local images. Prefer those files
 * even when an older backend record still contains a broken external URL.
 * This is a display-only policy: Settings saves the original uploaded image.
 */
export const VESSEL_IMAGE_PLACEHOLDER = 'assets/images/vessel/notfound.png';

/** Known gateway vessel fields. Declare them explicitly for TS4111 compliance. */
type VesselLike = {
  fvInfo?: unknown;
  fv?: unknown;
  vessel?: unknown;
  name?: unknown;
  Name?: unknown;
  vesselName?: unknown;
  VesselName?: unknown;
  prefix?: unknown;
  Prefix?: unknown;
  id?: unknown;
  _id?: unknown;
  img?: unknown;
  image?: unknown;
  imageUrl?: unknown;
  picture?: unknown;
};

function asVessel(value: unknown): VesselLike {
  return value !== null && typeof value === 'object' ? (value as VesselLike) : {};
}

function identities(vessel: unknown): string[] {
  const source = asVessel(vessel);
  const candidates = [source, asVessel(source.fvInfo), asVessel(source.fv), asVessel(source.vessel)];
  const values: unknown[] = typeof vessel === 'string' ? [vessel] : [];
  for (const item of candidates) {
    values.push(item.name, item.Name, item.vesselName, item.VesselName, item.prefix, item.Prefix, item.id, item._id);
  }
  return values
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ''));
}

/** Return a bundled photo when the vessel identity is known. */
export function getLocalVesselImage(vessel: unknown): string | null {
  const ids = identities(vessel);
  const matches = (fragment: string): boolean => ids.some((id) => id.includes(fragment));

  if (matches('zamrud')) return 'assets/images/vessel/bb_zamrud.jpg';
  if (matches('mvgemia')) return 'assets/images/vessel/mv_gemia.jpg';
  if (matches('intan')) return 'assets/images/vessel/bb_intan.jpg';
  if (matches('lazurit')) return 'assets/images/vessel/bb_mulia.jpg';
  if (matches('liberty')) return 'assets/images/vessel/bb_liberty209.jpg';
  if (matches('bongkot')) return 'assets/images/vessel/sc_bongkot.jpg';
  if (matches('choluedee')) return 'assets/images/vessel/sc_choluedee.jpg';
  if (matches('emerald')) return 'assets/images/vessel/sc_emerald.jpg';
  if (matches('brave')) return 'assets/images/vessel/sc_brave.jpg';
  if (ids.some(id => /(?:sc)?glory1$/.test(id))) return 'assets/images/vessel/glory1.jpg';
  if (ids.some(id => /(?:sc)?glory2$/.test(id))) return 'assets/images/vessel/glory2.jpg';
  if (ids.some(id => /(?:sc)?glory3$/.test(id))) return 'assets/images/vessel/glory3.jpg';
  if (ids.some(id => /(?:sc)?glory6$/.test(id))) return 'assets/images/vessel/glory6.jpg';
  if (ids.some(id => /(?:sc)?glory7$/.test(id))) return 'assets/images/vessel/glory7.jpg';
  if (matches('raja')) return 'assets/images/vessel/sc_raja.jpg';
  if (matches('sultan')) return 'assets/images/vessel/sc_sultan.jpg';
  if (matches('pailin')) return 'assets/images/vessel/sc_pailin.jpg';
  if (matches('winter')) return 'assets/images/vessel/sc_winter.jpg';
  return null;
}

/** Resolve a display URL without changing the API/persisted image field. */
export function getVesselImageSource(vessel: unknown, preferredImage?: unknown): string {
  const ids = identities(vessel);
  // BAHTERA ZAMRUD has a known-good bundled photo; however, honor a new
  // image uploaded through Settings (stored as a data URL) when one exists.
  const source = asVessel(vessel);
  const fvInfo = asVessel(source.fvInfo);
  const fv = asVessel(source.fv);
  const candidates: unknown[] = [
    preferredImage,
    fvInfo.img, fvInfo.image, fvInfo.imageUrl,
    fv.img, fv.image, fv.imageUrl,
    source.img, source.image, source.imageUrl, source.picture,
  ];
  const uploaded = candidates.find((value): value is string =>
    typeof value === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/i.test(value),
  );
  if (ids.some((id) => id.includes('zamrud'))) {
    return uploaded || 'assets/images/vessel/bb_zamrud.jpg';
  }
  // Keep the previously approved MV GEMIA photo consistent on every page.
  if (ids.some((id) => id.includes('mvgemia'))) return uploaded || 'assets/images/vessel/mv_gemia.jpg';

  const configured = candidates.find((value): value is string =>
    typeof value === 'string' && value.trim().length > 0,
  );
  return configured?.trim() || getLocalVesselImage(vessel) || VESSEL_IMAGE_PLACEHOLDER;
}

/** Try the vessel's local photo on a 404; stop retrying if even that fails. */
export function recoverVesselImage(event: Event, vessel?: unknown): void {
  const image = event.target;
  if (typeof HTMLImageElement === 'undefined' || !(image instanceof HTMLImageElement)) return;

  const localImage = getLocalVesselImage(vessel) || VESSEL_IMAGE_PLACEHOLDER;
  const current = image.getAttribute('src') || '';
  if (current === localImage) {
    if (localImage !== VESSEL_IMAGE_PLACEHOLDER) {
      image.src = VESSEL_IMAGE_PLACEHOLDER;
    } else {
      image.style.visibility = 'hidden';
    }
    return;
  }
  if (current === VESSEL_IMAGE_PLACEHOLDER) {
    image.style.visibility = 'hidden';
    return;
  }
  image.src = localImage;
}
