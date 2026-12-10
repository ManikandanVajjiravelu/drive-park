/// <reference types="google.maps" />

/**
 * The PlaceAutocompleteElement renders inside a closed shadow root, so only the host
 * properties Google documents can be themed: background-color, color and color-scheme.
 * `color-scheme` is what flips the widget's internal palette between light and dark.
 */
export function applyPlaceAutocompleteTheme(
  element: google.maps.places.PlaceAutocompleteElement,
  dark: boolean,
): void {
  element.style.setProperty("color-scheme", dark ? "dark" : "light");
}
