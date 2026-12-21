/**
 * Sentinel-1 SAR product search via official free Copernicus OData Catalogue.
 * No credentials. Metadata only. Preview requires auth.
 */
export async function searchSentinel1(regionPoly, limit = 5) {
  const base = 'https://catalogue.dataspace.copernicus.eu/odata/v1/Products';
  const filter = `Collection/Name eq 'SENTINEL-1' and OData.CSC.Intersects(area=geography'SRID=4326;${regionPoly}') and contains(Name,'IW_GRDH')`;
  const params = new URLSearchParams({
    '$filter': filter,
    '$top': String(limit),
    '$orderby': 'ContentDate/Start desc',
    '$select': 'Id,Name,ContentDate,PublicationDate,OriginDate'
  });
  const url = `${base}?${params.toString()}`;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      ok: true,
      products: (data.value || []).map(p => ({
        id: p.Id,
        name: p.Name,
        acquisitionStart: p.ContentDate?.Start || null,
        acquisitionEnd: p.ContentDate?.End || null,
        publicationDate: p.PublicationDate || null,
        originDate: p.OriginDate || null,
        status: 'PRODUCT AVAILABLE',
        previewStatus: 'METADATA ONLY',
        note: '預覽圖需要免費 Copernicus 帳號（本端未取得）'
      })),
      fetchedAt: new Date().toISOString(),
      source: 'Copernicus OData Catalogue'
    };
  } catch (e) {
    clearTimeout(t);
    return { ok: false, error: e.message || 'fetch failed', products: [], fetchedAt: new Date().toISOString() };
  }
}

export const SAR_REGIONS = [
  { id: 'tw', name: '台灣', poly: 'POLYGON((120.0 21.5,122.5 21.5,122.5 25.5,120.0 25.5,120.0 21.5))', lat: 23.7, lng: 121.0, zoom: 7 },
  { id: 'tw-north', name: '台灣北部', poly: 'POLYGON((121.0 24.5,122.2 24.5,122.2 25.5,121.0 25.5,121.0 24.5))', lat: 25.0, lng: 121.5, zoom: 9 },
  { id: 'tw-south', name: '台灣南部', poly: 'POLYGON((119.8 21.5,121.2 21.5,121.2 23.0,119.8 23.0,119.8 21.5))', lat: 22.6, lng: 120.3, zoom: 9 },
  { id: 'cn-fujian', name: '福建沿海', poly: 'POLYGON((117.5 23.5,120.5 23.5,120.5 26.5,117.5 26.5,117.5 23.5))', lat: 25.5, lng: 119.0, zoom: 7 },
  { id: 'cn-guangdong', name: '廣東沿海', poly: 'POLYGON((112.0 21.5,115.5 21.5,115.5 24.0,112.0 24.0,112.0 21.5))', lat: 23.0, lng: 113.5, zoom: 7 }
];
