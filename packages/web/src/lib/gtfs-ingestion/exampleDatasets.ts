// The example feeds of the landing page's Examples menu: their names and direct zip links. One list,
// read by the menu and by the URL import's tests (each link must pass the URL field's checks).
export type ExampleDataset = { name: string; label: string; url: string }

export const EXAMPLE_DATASETS: readonly ExampleDataset[] = [
  {
    name: "NYC Subway GTFS",
    label: "NYC Subway",
    url: "https://files.mobilitydatabase.org/mdb-511/mdb-511-202605310002/mdb-511-202605310002.zip",
  },
  {
    name: "CTA GTFS",
    label: "Chicago CTA",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/us-illinois-chicago-transit-authority-cta-gtfs-389.zip?alt=media",
  },
  {
    name: "Boston MBTA GTFS",
    label: "Boston MBTA",
    url: "https://www.googleapis.com/download/storage/v1/b/mdb-latest/o/us-massachusetts-massachusetts-bay-transportation-authority-mbta-gtfs-437.zip?alt=media",
  },
  {
    name: "San Diego Metro GTFS",
    label: "San Diego Metro",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/us-california-san-diego-international-airport-metropolitan-transit-system-mts-gtfs-13.zip?alt=media",
  },
  {
    name: "Budapest Metro GTFS",
    label: "Budapest Metro",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/hu-budapest-budapesti-kozlekedesi-kozpont-bkk-gtfs-990.zip?alt=media",
  },
  {
    name: "Paris Metro GTFS",
    label: "Paris Metro",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/fr-paris-ile-de-france-mobilite-gtfs-1026.zip?alt=media",
  },
]
