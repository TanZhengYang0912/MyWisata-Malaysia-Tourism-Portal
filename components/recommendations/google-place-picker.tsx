"use client";

import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import { MapPin, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export type RecommendationLocation = { placeId: string | null; name: string; formattedAddress: string; latitude: number; longitude: number };

export function GooglePlacePicker({ value, onChange }: { value: RecommendationLocation | null; onChange: (location: RecommendationLocation) => void }) {
  const { t } = useTranslation('customer');
  const autocompleteHost = useRef<HTMLDivElement>(null);
  const autocomplete = useRef<google.maps.places.PlaceAutocompleteElement | null>(null);
  const mapElement = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const marker = useRef<google.maps.Marker | null>(null);
  const markerConstructor = useRef<typeof google.maps.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const tRef = useRef(t);
  const [error, setError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
    tRef.current = t;
    if (!autocomplete.current) return;
    autocomplete.current.description = t('strictMigration.googleMaps.searchLabel');
    autocomplete.current.placeholder = t('strictMigration.googleMaps.searchPlaceholder');
  }, [onChange, t]);

  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!key || !autocompleteHost.current || !mapElement.current) {
      setError(tRef.current('strictMigration.googleMaps.notConfigured'));
      return;
    }
    let cancelled = false;
    setOptions({ key, v: 'weekly' });
    let mapClickListener: google.maps.MapsEventListener | null = null;
    let selectHandler: EventListener | null = null;
    let nominatimController: AbortController | null = null;
    let pinSelectionId = 0;
    let placeSelectionId = 0;

    Promise.all([
      importLibrary('maps') as Promise<google.maps.MapsLibrary>,
      importLibrary('geocoding') as Promise<google.maps.GeocodingLibrary>,
      importLibrary('marker') as Promise<google.maps.MarkerLibrary>,
      importLibrary('places') as Promise<google.maps.PlacesLibrary>,
    ]).then(([mapsLibrary, geocodingLibrary, markerLibrary, placesLibrary]) => {
      if (cancelled || !autocompleteHost.current || !mapElement.current) return;
      map.current = new mapsLibrary.Map(mapElement.current, {
        center: { lat: 3.139, lng: 101.6869 },
        zoom: 13,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
      setMapReady(true);
      markerConstructor.current = markerLibrary.Marker;
      const geocoder = new geocodingLibrary.Geocoder();
      mapClickListener = map.current.addListener('click', (event: google.maps.MapMouseEvent) => {
        if (!event.latLng) return;
        const currentPinSelectionId = ++pinSelectionId;
        placeSelectionId += 1;
        nominatimController?.abort();
        const point = event.latLng;
        geocoder.geocode({ location: point }).then(({ results }) => {
          if (cancelled || currentPinSelectionId !== pinSelectionId) return;
          const droppedPin = tRef.current('strictMigration.googleMaps.droppedPin');
          const address = results[0]?.formatted_address ?? `${droppedPin} (${point.lat().toFixed(5)}, ${point.lng().toFixed(5)})`;
          onChangeRef.current({ placeId: results[0]?.place_id ?? null, name: address.split(',')[0] || droppedPin, formattedAddress: address, latitude: point.lat(), longitude: point.lng() });
        }).catch(async () => {
          if (cancelled || currentPinSelectionId !== pinSelectionId) return;
          const droppedPin = tRef.current('strictMigration.googleMaps.droppedPin');
          const lat = point.lat();
          const lng = point.lng();
          const controller = new AbortController();
          nominatimController = controller;
          const timeoutId = window.setTimeout(() => controller.abort(), 4000);
          try {
            const reverseRes = await fetch(
              `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&format=jsonv2&addressdetails=1`,
              { headers: { Accept: 'application/json' }, signal: controller.signal },
            );
            if (reverseRes.ok) {
              const reversed = await reverseRes.json() as {
                display_name?: string;
                name?: string;
                address?: { road?: string; suburb?: string; city?: string; town?: string; state?: string };
              };
              const fullAddress = reversed.display_name?.trim();
              if (!cancelled && currentPinSelectionId === pinSelectionId && fullAddress && fullAddress.length >= 5) {
                const shortName = reversed.name?.trim()
                  || reversed.address?.road?.trim()
                  || reversed.address?.suburb?.trim()
                  || fullAddress.split(',')[0]?.trim()
                  || droppedPin;
                onChangeRef.current({ placeId: null, name: shortName, formattedAddress: fullAddress, latitude: lat, longitude: lng });
                return;
              }
            }
          } catch {
            // Fall back to coordinate label when both Google Geocoder and Nominatim are unavailable.
          } finally {
            window.clearTimeout(timeoutId);
          }
          if (cancelled || currentPinSelectionId !== pinSelectionId) return;
          onChangeRef.current({ placeId: null, name: droppedPin, formattedAddress: `${droppedPin} (${lat.toFixed(5)}, ${lng.toFixed(5)})`, latitude: lat, longitude: lng });
        });
      });
      const placeAutocomplete = new placesLibrary.PlaceAutocompleteElement({
        description: tRef.current('strictMigration.googleMaps.searchLabel'),
        placeholder: tRef.current('strictMigration.googleMaps.searchPlaceholder'),
        noInputIcon: true,
      });
      placeAutocomplete.style.display = 'block';
      placeAutocomplete.style.width = '100%';
      placeAutocomplete.style.minWidth = '0';
      placeAutocomplete.style.minHeight = '44px';
      placeAutocomplete.style.border = '0';
      placeAutocomplete.style.borderRadius = '0';
      placeAutocomplete.style.backgroundColor = 'transparent';
      placeAutocomplete.style.color = 'inherit';
      placeAutocomplete.style.fontFamily = 'inherit';
      placeAutocomplete.style.fontSize = '15px';
      placeAutocomplete.style.lineHeight = '1.5';
      placeAutocomplete.style.boxShadow = 'none';

      selectHandler = (event) => {
        const currentPlaceSelectionId = ++placeSelectionId;
        pinSelectionId += 1;
        nominatimController?.abort();
        void (async () => {
          try {
            const selectionEvent = event as google.maps.places.PlacePredictionSelectEvent;
            const prediction = selectionEvent.placePrediction.toPlace();
            const { place } = await prediction.fetchFields({ fields: ['id', 'displayName', 'formattedAddress', 'location'] });
            if (cancelled || currentPlaceSelectionId !== placeSelectionId) return;
            const point = place.location;
            const name = place.displayName?.trim();
            const formattedAddress = place.formattedAddress?.trim();
            if (!name || !formattedAddress || !point) return;
            const selected = {
              placeId: place.id || null,
              name,
              formattedAddress,
              latitude: point.lat(),
              longitude: point.lng(),
            };
            onChangeRef.current(selected);
            map.current?.panTo({ lat: selected.latitude, lng: selected.longitude });
            map.current?.setZoom(16);
          } catch {
            if (!cancelled) setError(tRef.current('strictMigration.googleMaps.loadError'));
          }
        })();
      };
      autocomplete.current = placeAutocomplete;
      autocompleteHost.current.appendChild(placeAutocomplete);
      placeAutocomplete.addEventListener('gmp-select', selectHandler);
      setError(null);
    }).catch(() => {
      if (!cancelled) setError(tRef.current('strictMigration.googleMaps.loadError'));
    });

    return () => {
      cancelled = true;
      pinSelectionId += 1;
      placeSelectionId += 1;
      nominatimController?.abort();
      mapClickListener?.remove();
      if (autocomplete.current && selectHandler) autocomplete.current.removeEventListener('gmp-select', selectHandler);
      autocomplete.current?.remove();
      autocomplete.current = null;
      markerConstructor.current = null;
      marker.current?.setMap(null);
      marker.current = null;
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapReady || !map.current || !value) return;
    const position = { lat: value.latitude, lng: value.longitude };
    map.current.panTo(position);
    map.current.setZoom(16);
    marker.current?.setMap(null);
    if (!markerConstructor.current) return;
    marker.current = new markerConstructor.current({ map: map.current, position, title: value.name });
  }, [mapReady, value]);

  return <div className="space-y-2">
    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t('strictMigration.googleMaps.location')}</label>
    {/* The Places widget owns its input; its host styling keeps the existing search row layout. */}
    <div className="flex min-h-12 min-w-0 items-center gap-2.5 border-b-2 border-primary/15 px-1 transition-colors hover:border-primary/40 focus-within:border-primary"><Search size={18} className="shrink-0 text-primary" aria-hidden="true" /><div ref={autocompleteHost} className="min-w-0 flex-1" /></div>
    <div ref={mapElement} aria-label={t('strictMigration.googleMaps.picker')} className="h-64 w-full overflow-hidden rounded-xl border border-border bg-muted" />
    {mapReady && !value && <p className="text-xs text-muted-foreground">{t('strictMigration.googleMaps.hint')}</p>}
    {value && <div className="flex gap-2 rounded-xl bg-primary/5 p-3 text-xs text-foreground"><MapPin size={15} className="shrink-0 text-primary" /><span><strong>{value.name}</strong><br />{value.formattedAddress}</span></div>}
    {error && <p className="text-xs text-destructive">{error}</p>}
  </div>;
}
