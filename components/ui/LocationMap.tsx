"use client";
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-namespace */

import { useEffect, useRef, useState, useCallback } from "react";
import { MapPin, Layers, ExternalLink, Loader2, Scan } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { formatDateTime } from "@/lib/utils/format";

// Ambient type declarations for Google Maps JavaScript API
declare global {
  interface Window {
    google?: any;
  }
  namespace google {
    namespace maps {
      type MapTypeStyle = {
        elementType?: string;
        featureType?: string;
        stylers: Record<string, string | number | boolean>[];
      };
      enum MapTypeId {
        ROADMAP = "roadmap",
        SATELLITE = "satellite",
        HYBRID = "hybrid",
        TERRAIN = "terrain",
      }
      enum SymbolPath {
        CIRCLE = 0,
        FORWARD_CLOSED_ARROW = 1,
        FORWARD_OPEN_ARROW = 2,
        BACKWARD_CLOSED_ARROW = 3,
        BACKWARD_OPEN_ARROW = 4,
      }
      class Point {
        constructor(x: number, y: number);
      }
      class LatLngBounds {
        extend(latLng: { lat: number; lng: number }): LatLngBounds;
      }
      namespace event {
        function addListenerOnce(instance: object, eventName: string, handler: () => void): { remove(): void };
      }
      class InfoWindow {
        constructor(opts?: Record<string, unknown>);
        setContent(content: string | Element): void;
        open(map: Map, anchor?: Marker): void;
        close(): void;
        addListener(event: string, handler: () => void): void;
      }
      class Marker {
        constructor(opts?: Record<string, unknown>);
        setMap(map: Map | null): void;
        addListener(event: string, handler: () => void): void;
      }
      class Polyline {
        constructor(opts?: Record<string, unknown>);
        setMap(map: Map | null): void;
      }
      class Map {
        constructor(el: HTMLElement, opts?: Record<string, unknown>);
        setCenter(latLng: { lat: number; lng: number }): void;
        setZoom(zoom: number): void;
        getZoom(): number | undefined;
        fitBounds(bounds: LatLngBounds, padding?: number | Record<string, number>): void;
        setMapTypeId(type: MapTypeId | string): void;
        setOptions(opts: Record<string, unknown>): void;
      }
    }
  }
}

export type MapPoint = {
  id: string;
  latitude: number;
  longitude: number;
  label: string;
  serialNumber?: string;
  online?: boolean;
};

export type TrailPoint = {
  id: string;
  latitude: number;
  longitude: number;
  timestamp: string;
};

const HEIGHT = 420;

// Dark theme map styling matching Hybrid Networks dark palette. Land, water and
// country borders are kept far enough apart to read at world zoom.
const GOOGLE_MAPS_DARK_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#1F2A37" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#111827" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#9CA3AF" }] },
  { featureType: "administrative.country", elementType: "geometry.stroke", stylers: [{ color: "#4B5563" }] },
  { featureType: "administrative.province", elementType: "geometry.stroke", stylers: [{ color: "#374151" }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#D1D5DB" }] },
  { featureType: "landscape.natural", elementType: "geometry", stylers: [{ color: "#1F2A37" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2B3646" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#1A222C" }] },
  { featureType: "road", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#374357" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0A1220" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#4B6A9B" }] },
  { featureType: "water", elementType: "labels.text.stroke", stylers: [{ color: "#0A1220" }] },
];

// Never zoom out past one world width, so the map has no grey bands or repeated continents.
const MIN_ZOOM = 2;
// Cap auto-fit zoom so terminals that sit close together still show their surroundings.
const MAX_FIT_ZOOM = 12;
const FIT_PADDING = { top: 64, right: 56, bottom: 40, left: 56 };

function normalizeLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

// Meridians that cross open ocean end to end, preferred as the world's edge so it never cuts
// through a continent: the mid-Atlantic (Europe/Africa left, Americas right) and the Bering
// Strait (classic Pacific-at-the-edge world map).
const OCEAN_SEAMS = [-25, -169];
// How far (in degrees of longitude) a preferred seam must stay from every plotted coordinate.
const SEAM_CLEARANCE = 20;

function lngDistance(a: number, b: number): number {
  const d = Math.abs(normalizeLng(a) - normalizeLng(b));
  return Math.min(d, 360 - d);
}

/**
 * Keeps the whole viewport inside one copy of the world, so dragging never shows repeated
 * continents and nothing past the poles. The world's edge (seam) goes on whichever ocean
 * meridian stays furthest from the plotted coordinates; if both are too close to a terminal,
 * it goes in the middle of the widest empty stretch of longitude. Either way the terminals
 * stay together instead of being split across the edge.
 *
 * The span is just under 360°: Google treats an exact -180..180 restriction as "no limit".
 */
function worldRestriction(lngs: number[]) {
  let seam = OCEAN_SEAMS[0];
  if (lngs.length > 0) {
    const sorted = [...new Set(lngs.map(normalizeLng))].sort((a, b) => a - b);
    const clearance = (seamLng: number) => Math.min(...sorted.map((l) => lngDistance(l, seamLng)));
    const best = OCEAN_SEAMS.map((lng) => ({ lng, clear: clearance(lng) })).sort((a, b) => b.clear - a.clear)[0];

    if (best.clear >= SEAM_CLEARANCE) {
      seam = best.lng;
    } else {
      let gapStart = sorted[sorted.length - 1];
      let widest = sorted[0] + 360 - gapStart; // gap across the antimeridian
      for (let i = 0; i < sorted.length - 1; i++) {
        const gap = sorted[i + 1] - sorted[i];
        if (gap > widest) {
          widest = gap;
          gapStart = sorted[i];
        }
      }
      seam = gapStart + widest / 2;
    }
  }
  return {
    latLngBounds: { north: 85, south: -85, west: normalizeLng(seam + 0.05), east: normalizeLng(seam - 0.05) },
    strictBounds: true,
  };
}

let googleMapsScriptPromise: Promise<void> | null = null;

function loadGoogleMapsScript(apiKey: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.google?.maps) return Promise.resolve();
  if (googleMapsScriptPromise) return googleMapsScriptPromise;

  googleMapsScriptPromise = new Promise((resolve, reject) => {
    // Check if already in document
    const existing = document.querySelector('script[src*="maps.googleapis.com/maps/api/js"]');
    if (existing) {
      if (window.google?.maps) {
        resolve();
      } else {
        existing.addEventListener("load", () => resolve());
        existing.addEventListener("error", (e) => reject(e));
      }
      return;
    }

    const script = document.createElement("script");
    const keyQuery = apiKey ? `&key=${encodeURIComponent(apiKey)}` : "";
    script.src = `https://maps.googleapis.com/maps/api/js?v=weekly${keyQuery}&libraries=geometry`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = (err) => {
      googleMapsScriptPromise = null;
      reject(err);
    };
    document.head.appendChild(script);
  });

  return googleMapsScriptPromise;
}

export function LocationMap({
  points,
  trail = [],
  selectedId,
  onSelectPoint,
  height = HEIGHT,
}: {
  points: MapPoint[];
  trail?: TrailPoint[];
  selectedId?: string;
  onSelectPoint?: (id: string) => void;
  height?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef<Map<string, google.maps.Marker>>(new Map());
  const trailPolylineRef = useRef<google.maps.Polyline | null>(null);
  const trailMarkersRef = useRef<google.maps.Marker[]>([]);
  const infoWindowRef = useRef<google.maps.InfoWindow | null>(null);
  // The coordinates the view was last fitted to. Re-fitting only when they change keeps the
  // map from jumping back on every terminal click or 60-second refresh.
  const lastFitKeyRef = useRef<string>("");
  // Pending zoom-cap listener from the last fit. A fit that doesn't move the map never fires
  // "idle", so it's removed before the next fit rather than left to snap a later manual zoom.
  const zoomCapListenerRef = useRef<{ remove(): void } | null>(null);

  const [mapLoaded, setMapLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mapType, setMapType] = useState<"dark" | "satellite">("dark");

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";

  // Load Google Maps API script
  useEffect(() => {
    let mounted = true;
    loadGoogleMapsScript(apiKey)
      .then(() => {
        if (mounted) setMapLoaded(true);
      })
      .catch((err) => {
        if (mounted) {
          console.error("Google Maps load error:", err);
          setLoadError("Unable to load Google Maps.");
        }
      });
    return () => {
      mounted = false;
    };
  }, [apiKey]);

  // Initialize Map
  useEffect(() => {
    if (!mapLoaded || !containerRef.current || mapInstanceRef.current) return;

    const firstPoint = points[0] || trail[0];
    const initialCenter = firstPoint
      ? { lat: firstPoint.latitude, lng: firstPoint.longitude }
      : { lat: 3.139, lng: 101.6869 }; // Default center

    const map = new google.maps.Map(containerRef.current, {
      center: initialCenter,
      zoom: points.length === 1 ? 12 : MIN_ZOOM,
      minZoom: MIN_ZOOM,
      restriction: worldRestriction([...points, ...trail].map((p) => p.longitude)),
      // Lets the restricted minimum zoom match the box width exactly instead of rounding up.
      isFractionalZoomEnabled: true,
      mapTypeId: mapType === "satellite" ? google.maps.MapTypeId.HYBRID : google.maps.MapTypeId.ROADMAP,
      styles: mapType === "dark" ? GOOGLE_MAPS_DARK_STYLE : undefined,
      disableDefaultUI: false,
      zoomControl: true,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true,
      backgroundColor: "#141A22",
    });

    const infoWindow = new google.maps.InfoWindow({
      pixelOffset: new google.maps.Point(0, -16),
    });
    infoWindow.addListener("domready", () => {
      const closeBtn = document.getElementById("custom-map-infowindow-close");
      if (closeBtn) {
        closeBtn.onclick = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          infoWindowRef.current?.close();
        };
      }
    });
    infoWindowRef.current = infoWindow;
    mapInstanceRef.current = map;
  }, [mapLoaded, mapType, points, trail]);

  // Hook custom close handler on window
  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).__closeMapInfoWindow = () => {
        infoWindowRef.current?.close();
      };
    }
    return () => {
      if (typeof window !== "undefined") {
        delete (window as any).__closeMapInfoWindow;
      }
    };
  }, []);

  // Update map style when mapType changes
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    if (mapType === "satellite") {
      mapInstanceRef.current.setMapTypeId(google.maps.MapTypeId.HYBRID);
      mapInstanceRef.current.setOptions({ styles: undefined });
    } else {
      mapInstanceRef.current.setMapTypeId(google.maps.MapTypeId.ROADMAP);
      mapInstanceRef.current.setOptions({ styles: GOOGLE_MAPS_DARK_STYLE });
    }
  }, [mapType]);

  // With several terminals the view frames all of them; the selected terminal's history trail
  // is drawn but doesn't widen the view. A single terminal frames itself plus its trail.
  const fitCoords = useCallback((): { lat: number; lng: number }[] => {
    const terminalCoords = points.map((p) => ({ lat: p.latitude, lng: p.longitude }));
    if (points.length > 1) return terminalCoords;
    return [...terminalCoords, ...trail.map((t) => ({ lat: t.latitude, lng: t.longitude }))];
  }, [points, trail]);

  const fitToView = useCallback(
    (force = false) => {
      const map = mapInstanceRef.current;
      if (!map) return;
      const coords = fitCoords();
      if (coords.length === 0) return;

      const key = coords.map((c) => `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`).join("|");
      if (!force && key === lastFitKeyRef.current) return;
      lastFitKeyRef.current = key;
      zoomCapListenerRef.current?.remove();
      zoomCapListenerRef.current = null;
      map.setOptions({ restriction: worldRestriction(coords.map((c) => c.lng)) });

      const distinct = new Set(key.split("|"));
      if (distinct.size === 1) {
        map.setCenter(coords[0]);
        map.setZoom(13);
        return;
      }

      const bounds = new google.maps.LatLngBounds();
      coords.forEach((c) => bounds.extend(c));
      map.fitBounds(bounds, FIT_PADDING);
      zoomCapListenerRef.current = google.maps.event.addListenerOnce(map, "idle", () => {
        zoomCapListenerRef.current = null;
        const zoom = map.getZoom();
        if (zoom !== undefined && zoom > MAX_FIT_ZOOM) map.setZoom(MAX_FIT_ZOOM);
      });
    },
    [fitCoords]
  );

  const openInfoWindow = useCallback(
    (point: MapPoint, marker: google.maps.Marker) => {
      if (!infoWindowRef.current || !mapInstanceRef.current) return;
      const isOnline = point.online !== false;
      const statusColor = isOnline ? "#00CF90" : "#9CA3AF";
      const statusBg = isOnline ? "rgba(0, 207, 144, 0.15)" : "rgba(156, 163, 175, 0.15)";
      const statusBorder = isOnline ? "rgba(0, 207, 144, 0.35)" : "rgba(156, 163, 175, 0.35)";
      const statusText = isOnline ? "ONLINE" : "OFFLINE";

      const hasDistinctSerial = Boolean(point.serialNumber && point.serialNumber !== point.label);
      const serialHtml = hasDistinctSerial
        ? `<div style="font-size: 9.5px; color: #9CA3AF; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; letter-spacing: 0.2px; margin-top: 1px;">${point.serialNumber}</div>`
        : "";

      const content = `
        <div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #F9FAFB; min-width: 200px; max-width: fit-content; padding: 0; user-select: none; position: relative;">
          <!-- Custom Compact Close Button -->
          <button
            id="custom-map-infowindow-close"
            type="button"
            onclick="window.__closeMapInfoWindow && window.__closeMapInfoWindow()"
            style="
              position: absolute;
              top: -1px;
              right: -1px;
              width: 18px;
              height: 18px;
              display: inline-flex;
              align-items: center;
              justify-content: center;
              border-radius: 4px;
              background: rgba(255, 255, 255, 0.08);
              border: 1px solid rgba(255, 255, 255, 0.14);
              color: #9CA3AF;
              cursor: pointer;
              padding: 0;
              margin: 0;
              line-height: 1;
              box-sizing: border-box;
              transition: all 0.15s ease;
            "
            onmouseover="this.style.background='rgba(255,255,255,0.2)'; this.style.color='#FFFFFF';"
            onmouseout="this.style.background='rgba(255,255,255,0.08)'; this.style.color='#9CA3AF';"
            aria-label="Close"
            title="Close"
          >
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="pointer-events: none;">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>

          <!-- Header (Title & Status) -->
          <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 6px; padding-right: 22px;">
            <div style="min-width: 0;">
              <div style="font-weight: 700; font-size: 13px; color: #00CF90; letter-spacing: 0.2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2;">
                ${point.label}
              </div>
              ${serialHtml}
            </div>
            <span style="display: inline-flex; align-items: center; gap: 3.5px; font-size: 9px; font-weight: 700; text-transform: uppercase; background: ${statusBg}; color: ${statusColor}; padding: 1.5px 6px; border-radius: 9999px; border: 1px solid ${statusBorder}; white-space: nowrap; flex-shrink: 0;">
              <span style="display:inline-block; width: 4.5px; height: 4.5px; border-radius: 50%; background: ${statusColor};"></span>
              ${statusText}
            </span>
          </div>

          <!-- Coordinates -->
          <div style="font-size: 10.5px; color: #9CA3AF; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; background: rgba(255,255,255,0.04); padding: 4px 7px; border-radius: 5px; border: 1px solid rgba(255,255,255,0.08); margin-bottom: 6px; display: flex; align-items: center; gap: 5px;">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#00CF90" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/><circle cx="12" cy="9" r="2.5"/></svg>
            <span>${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}</span>
          </div>

          <!-- Footer -->
          <div style="display: flex; align-items: center; justify-content: space-between; font-size: 10px; color: #60A5FA; font-weight: 500;">
            <span style="opacity: 0.9;">Click to select</span>
            <span style="color: #6B7280; font-size: 9px; display: inline-flex; align-items: center; gap: 3px;">
              <span style="width: 4px; height: 4px; border-radius: 50%; background: #00CF90; display: inline-block;"></span>
              GPS Fix
            </span>
          </div>
        </div>
      `;

      infoWindowRef.current.setContent(content);
      infoWindowRef.current.open(mapInstanceRef.current, marker);
    },
    []
  );

  // Render Markers and Trails
  useEffect(() => {
    if (!mapLoaded || !mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    // Clear old markers
    markersRef.current.forEach((marker) => marker.setMap(null));
    markersRef.current.clear();

    // Clear old trail
    if (trailPolylineRef.current) {
      trailPolylineRef.current.setMap(null);
      trailPolylineRef.current = null;
    }
    trailMarkersRef.current.forEach((m) => m.setMap(null));
    trailMarkersRef.current = [];

    // Plot Points (Terminals)
    points.forEach((p) => {
      const isSelected = selectedId === p.id;
      const color = p.online !== false ? "#00CF90" : "#6B7280";

      const marker = new google.maps.Marker({
        position: { lat: p.latitude, lng: p.longitude },
        map,
        title: p.label,
        zIndex: isSelected ? 100 : 10,
        icon: {
          path: "M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z",
          fillColor: color,
          fillOpacity: 1,
          strokeColor: isSelected ? "#FFFFFF" : "#0B0F14",
          strokeWeight: isSelected ? 2.5 : 1.5,
          scale: isSelected ? 1.8 : 1.4,
          anchor: new google.maps.Point(12, 22),
        },
      });

      marker.addListener("click", () => {
        onSelectPoint?.(p.id);
        openInfoWindow(p, marker);
      });

      if (isSelected) {
        openInfoWindow(p, marker);
      }

      markersRef.current.set(p.id, marker);
    });

    // Plot History Trail
    if (trail.length > 0) {
      const sortedTrail = [...trail].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      const pathCoordinates = sortedTrail.map((t) => ({ lat: t.latitude, lng: t.longitude }));

      const polyline = new google.maps.Polyline({
        path: pathCoordinates,
        geodesic: true,
        strokeColor: "#3B82F6",
        strokeOpacity: 0.85,
        strokeWeight: 3,
        map,
      });
      trailPolylineRef.current = polyline;

      // Small dots on historical points
      sortedTrail.forEach((tp) => {
        const dotMarker = new google.maps.Marker({
          position: { lat: tp.latitude, lng: tp.longitude },
          map,
          title: formatDateTime(tp.timestamp),
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 3,
            fillColor: "#3B82F6",
            fillOpacity: 0.9,
            strokeColor: "#1E3A8A",
            strokeWeight: 1,
          },
        });
        trailMarkersRef.current.push(dotMarker);
      });
    }

    fitToView();
  }, [mapLoaded, points, trail, selectedId, onSelectPoint, openInfoWindow, fitToView]);

  if (points.length === 0 && trail.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-line text-xs text-text-muted">
        No coordinates to plot on Google Maps.
      </div>
    );
  }

  const primaryPoint = points.find((p) => p.id === selectedId) || points[0] || trail[0];
  const googleMapsExternalUrl = primaryPoint
    ? `https://www.google.com/maps?q=${primaryPoint.latitude},${primaryPoint.longitude}`
    : "https://maps.google.com";

  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-surface-raised">
      {/* Dark Theme Google Maps InfoWindow Overrides */}
      <style>{`
        .gm-style .gm-style-iw,
        .gm-style .gm-style-iw-c {
          max-width: fit-content !important;
        }
        .gm-style .gm-style-iw-c {
          position: relative !important;
          background-color: #0b0f14 !important;
          border: 1px solid #232a33 !important;
          border-radius: 10px !important;
          padding: 8px 10px !important;
          box-shadow: 0 16px 28px -4px rgba(0, 0, 0, 0.8), 0 4px 10px rgba(0, 0, 0, 0.6) !important;
          max-width: fit-content !important;
        }
        .gm-style .gm-style-iw-tc::after {
          background-color: #0b0f14 !important;
          box-shadow: -1px 1px 2px rgba(0, 0, 0, 0.5) !important;
        }
        .gm-style .gm-style-iw-d {
          overflow: hidden !important;
          padding: 0 !important;
          max-width: fit-content !important;
          max-height: none !important;
        }
        /* Completely eliminate Google's native header and oversized close button */
        .gm-style .gm-ui-hover-effect,
        .gm-ui-hover-effect,
        .gm-style-iw-c > header,
        .gm-style-iw-c header,
        gmp-internal-dialog header {
          display: none !important;
          visibility: hidden !important;
          opacity: 0 !important;
          pointer-events: none !important;
          height: 0 !important;
          width: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
        }
      `}</style>

      {/* Map Control Bar */}
      <div className="absolute right-3 top-3 z-10 flex items-center gap-2 rounded-lg border border-line bg-surface/90 p-1 backdrop-blur-md shadow-lg">
        <button
          type="button"
          onClick={() => setMapType("dark")}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
            mapType === "dark" ? "bg-accent-green text-surface-dark font-semibold" : "text-text-secondary hover:text-text-primary"
          )}
        >
          <Layers className="size-3.5" />
          Dark Map
        </button>
        <button
          type="button"
          onClick={() => setMapType("satellite")}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
            mapType === "satellite" ? "bg-accent-green text-surface-dark font-semibold" : "text-text-secondary hover:text-text-primary"
          )}
        >
          <Layers className="size-3.5" />
          Satellite
        </button>
        {points.length > 1 && (
          <button
            type="button"
            onClick={() => fitToView(true)}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:text-text-primary"
            title="Show all terminals"
          >
            <Scan className="size-3.5" />
            Fit All
          </button>
        )}
        <a
          href={googleMapsExternalUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-text-muted hover:text-accent-blue transition-colors"
          title="Open in Google Maps"
        >
          <ExternalLink className="size-3.5" />
        </a>
      </div>

      {/* Map Container */}
      <div
        ref={containerRef}
        style={{ height }}
        className="w-full bg-[#141A22] transition-opacity duration-300"
      >
        {!mapLoaded && !loadError && (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-text-muted">
            <Loader2 className="size-4 animate-spin text-accent-green" />
            Loading Google Maps...
          </div>
        )}
        {loadError && (
          <div className="flex h-full flex-col items-center justify-center p-4 text-center">
            <MapPin className="size-8 text-amber mb-2" />
            <p className="text-sm font-semibold text-text-primary">Google Maps</p>
            <p className="text-xs text-text-muted mt-1 max-w-sm">
              Coordinates: {primaryPoint ? `${primaryPoint.latitude.toFixed(5)}, ${primaryPoint.longitude.toFixed(5)}` : "Available"}
            </p>
            <a
              href={googleMapsExternalUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-accent-green px-3 py-1.5 text-xs font-semibold text-surface-dark"
            >
              Open in Google Maps
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        )}
      </div>

      {/* Footer Legend */}
      <div className="flex items-center gap-3 border-t border-line px-3 py-2 text-[11px] text-text-muted bg-surface-raised">
        <MapPin className="size-3 text-accent-green" />
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full bg-accent-green" /> Online Terminal
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full bg-text-muted" /> Offline Terminal
        </span>
        {trail.length > 0 && (
          <span className="flex items-center gap-1">
            <span className="h-0.5 w-3 bg-accent-blue" /> GPS History Trail
          </span>
        )}
        <span className="ml-auto font-medium text-text-secondary flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-accent-green animate-pulse" /> Google Maps Live
        </span>
      </div>
    </div>
  );
}

