import {
  getLocalVesselImage,
  getVesselImageSource,
  recoverVesselImage,
  VESSEL_IMAGE_PLACEHOLDER,
} from './vessel-image.util';

describe('vessel-image display policy', () => {
  it('uses the bundled BAHTERA ZAMRUD photo in place of a stale gateway URL', () => {
    expect(getVesselImageSource({
      fvInfo: { name: 'BAHTERA ZAMRUD', prefix: 'BB_ZAMRUD', img: 'https://old.example/missing.jpg' },
    })).toBe('assets/images/vessel/bb_zamrud.jpg');
  });

  it('recognizes vessel name and prefix even if the API uses separate nesting', () => {
    expect(getVesselImageSource({ fv: { prefix: 'BB_ZAMRUD' }, img: 'broken.jpg' }))
      .toBe('assets/images/vessel/bb_zamrud.jpg');
    expect(getVesselImageSource({ name: 'MV GEMIA', image: 'broken.jpg' }))
      .toBe('assets/images/vessel/mv_gemia.jpg');
  });

  it('still shows a freshly uploaded Settings photo for BAHTERA ZAMRUD', () => {
    const image = 'data:image/jpeg;base64,AAAA';
    expect(getVesselImageSource({ name: 'BAHTERA ZAMRUD', image })).toBe(image);
  });

  it('preserves noncanonical API photos and uses a local fallback if missing', () => {
    expect(getVesselImageSource({ name: 'SC WINTER', image: 'https://example.com/photo.jpg' }))
      .toBe('https://example.com/photo.jpg');
    expect(getVesselImageSource({ name: 'SC WINTER', image: '' }))
      .toBe('assets/images/vessel/sc_winter.jpg');
    expect(getVesselImageSource({ name: 'UNLISTED VESSEL', image: '' }))
      .toBe(VESSEL_IMAGE_PLACEHOLDER);
    expect(getLocalVesselImage({ name: 'UNLISTED VESSEL' })).toBeNull();
  });

  it('recovers a broken URL once and does not loop on a broken placeholder', () => {
    const img = document.createElement('img');
    img.setAttribute('src', 'https://old.example/missing.jpg');
    recoverVesselImage({ target: img } as unknown as Event, { name: 'BAHTERA ZAMRUD' });
    expect(img.getAttribute('src')).toBe('assets/images/vessel/bb_zamrud.jpg');

    recoverVesselImage({ target: img } as unknown as Event, { name: 'BAHTERA ZAMRUD' });
    expect(img.getAttribute('src')).toBe(VESSEL_IMAGE_PLACEHOLDER);

    recoverVesselImage({ target: img } as unknown as Event, { name: 'BAHTERA ZAMRUD' });
    expect(img.style.visibility).toBe('hidden');
  });
});

 describe('New vessel image identity', () => {
  it('does not give SC GLORY 11 the SC GLORY 1 photo', () => {
    expect(getLocalVesselImage({ name: 'SC GLORY 11' })).toBeNull();
    expect(getLocalVesselImage({ name: 'SC GLORY 1' })).toBe('assets/images/vessel/glory1.jpg');
  });
  it('honors a newly uploaded MV GEMIA photo', () => {
    const image = 'data:image/png;base64,AAAA';
    expect(getVesselImageSource({ name: 'MV GEMIA', image })).toBe(image);
  });
});
