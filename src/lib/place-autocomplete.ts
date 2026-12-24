/// <reference types="google.maps" />

/**
 * Thin wrapper around the Places API (New) PlaceAutocompleteElement.
 *
 * The legacy `new google.maps.places.Autocomplete(input)` is closed to new customers, and the
 * replacement is a self-contained web component with a closed shadow root: it renders its own
 * input, so callers hand us a mount container instead of an input ref.
 */

/**
 * The element renders inside a closed shadow root, so only the host properties Google
 * documents can be themed: background-color, color and color-scheme. `color-scheme` is what
 * flips the widget's internal palette between light and dark.
 */
export function applyPlaceAutocompleteTheme(
  element: google.maps.places.PlaceAutocompleteElement,
  dark: boolean,
): void {
  element.style.setProperty("color-scheme", dark ? "dark" : "light");
}

export type PlacePick = {
  lat: number;
  lng: number;
  viewport: google.maps.LatLngBounds | null;
  displayName: string | null;
  formattedAddress: string | null;
  /** Sublocality / neighbourhood / locality, used to prefill the slot's area. */
  area: string | null;
};

type AttachOptions = {
  placeholder: string;
  dark: boolean;
  /** Hide Google's own X so the host owns the single clear path. */
  noClearButton?: boolean;
  onPick: (pick: PlacePick) => void;
};

function areaFrom(components: readonly google.maps.places.AddressComponent[]): string | null {
  const textFor = (type: string) =>
    components.find((component) => component.types.includes(type))?.longText ?? null;
  return textFor("sublocality") ?? textFor("neighborhood") ?? textFor("locality");
}

export async function attachPlaceAutocomplete(
  g: typeof google,
  container: HTMLElement,
  options: AttachOptions,
): Promise<google.maps.places.PlaceAutocompleteElement | null> {
  // Belt and braces: this module is inside the SSR graph. It must never touch the DOM or the
  // Maps library during a server render, even if a caller slips out of an effect.
  if (typeof window === "undefined") return null;
  try {
    const places = (await g.maps.importLibrary("places")) as google.maps.PlacesLibrary;
    const element = new places.PlaceAutocompleteElement({
      placeholder: options.placeholder,
      includedRegionCodes: ["in"],
      noClearButton: options.noClearButton ?? false,
    });

    // The host element exposes background-color, color and color-scheme; everything inside
    // the shadow root is Google-owned. These two lines are the entire theme surface.
    element.style.setProperty("width", "100%");
    // Semantic tokens so the host follows a scoped dark shell (/map) and app dark theme;
    // the inline `--color-*` aliases resolve to the light :root values.
    element.style.setProperty("background-color", "var(--card)");
    element.style.setProperty("color", "var(--card-foreground)");
    applyPlaceAutocompleteTheme(element, options.dark);

    element.addEventListener("gmp-select", (event) => {
      const select = event as google.maps.places.PlacePredictionSelectEvent;
      void (async () => {
        try {
          const place = select.placePrediction.toPlace();
          await place.fetchFields({
            fields: [
              "location",
              "viewport",
              "displayName",
              "formattedAddress",
              "addressComponents",
            ],
          });
          if (!place.location) return;
          options.onPick({
            lat: place.location.lat(),
            lng: place.location.lng(),
            viewport: place.viewport ?? null,
            displayName: place.displayName ?? null,
            formattedAddress: place.formattedAddress ?? null,
            area: areaFrom(place.addressComponents ?? []),
          });
        } catch {
          // A failed place lookup leaves the current pin alone; do not interrupt the flow.
        }
      })();
    });

    container.replaceChildren(element);
    return element;
  } catch {
    // Missing Places API (New) enablement or a blocked library: the map stays usable.
    return null;
  }
}

/**
 * Clears the widget's own input. The element owns its text, so callers cannot clear it by
 * resetting a React state value — this is the one supported way back to an empty box.
 */
export function clearPlaceAutocomplete(
  element: google.maps.places.PlaceAutocompleteElement | null,
): void {
  if (!element) return;
  element.value = "";
}
