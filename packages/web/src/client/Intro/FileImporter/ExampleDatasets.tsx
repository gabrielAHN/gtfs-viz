// The example feeds under the drop zone: a compact list of buttons, each loading its feed with the
// landing page's mode.
export const ExampleDataDict = [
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

export const EXAMPLES_HEADING = "Or try an example"

export default function ExampleDatasets({
  handleExampleFileUpload,
}: {
  handleExampleFileUpload: (url: string) => void
}) {
  return (
    <div className="flex w-full flex-col items-center gap-2" data-testid="example-datasets">
      <h2 id="example-datasets-heading" className="text-xs font-medium text-muted-foreground">
        {EXAMPLES_HEADING}
      </h2>
      <ul
        aria-labelledby="example-datasets-heading"
        className="flex flex-wrap justify-center gap-1.5"
      >
        {ExampleDataDict.map((item) => (
          <li key={item.name}>
            <button
              type="button"
              data-example={item.name}
              onClick={() => handleExampleFileUpload(item.url)}
              className="whitespace-nowrap rounded-full border border-muted-foreground/40 bg-background px-2.5 py-1 text-sm leading-tight text-foreground ring-offset-background transition-colors hover:border-primary hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
