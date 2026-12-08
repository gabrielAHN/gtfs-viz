import {
  insertTableRow,
  editTableRow,
  editNewTableRow,
  deleteEditRow,
  truncateTable,
  refreshMaterializedTable,
} from "@/lib/duckdb/DataEditing/insertData"
import { formatSqlValue } from "@/lib/duckdb/QueryHelper"
import { deletePathwaysOfStopsCascade } from "@/lib/duckdb/DataEditing/editPathways"
import { stopDeleteSeeds } from "@/lib/duckdb/DataEditing/deleteCascade"
import { logger } from "@/lib/logger"
import {
  editTableSeeds,
  recheckAfterSave,
  recheckBefore,
  withRecheck,
} from "@/lib/gtfs-validation/recheck"

const EDIT_TABLE_TO_MATERIALIZED: Record<string, string[]> = {
  EditStopTable: ["StopsTable", "StationsTable"],
  EditRouteTable: ["RoutesTable"],
  EditTripsTable: ["TripsTable"],
  EditCalendarTable: ["CalendarTable"],
  EditStopTimesTable: ["TripsTable"],
}

const mutationEditStationFnWrites = async ({ conn, formData, SelectStation }) => {
  if (SelectStation.status === "") {
    await editTableRow({
      conn,
      table: "EditStopTable",
      column: "row_id",
      formData: {
        row_id: SelectStation.row_id,
        stop_id: formData.stopId,
        stop_name: formData.name,
        wheelchair_status: formData.wheelchair || null,
        stop_lat: parseFloat(formData.lat),
        stop_lon: parseFloat(formData.lon),
        location_type_name: formData.location_type_name,
        parent_station: formData.parent_station || null,
        level_id: formData.level_id || null,
        status: "edit",
      },
    })
  } else if (SelectStation.status === "new" || SelectStation.status === "new edit") {
    await editNewTableRow({
      conn,
      table: "EditStopTable",
      column: "row_id",
      old_stop: SelectStation.row_id,
      formData: {
        row_id: SelectStation.row_id,
        stop_id: formData.stopId,
        stop_name: formData.name,
        wheelchair_status: formData.wheelchair || null,
        stop_lat: parseFloat(formData.lat),
        stop_lon: parseFloat(formData.lon),
        location_type_name: formData.location_type_name,
        parent_station: formData.parent_station || null,
        level_id: formData.level_id || null,
        status: "new edit",
      },
    })
  } else if (SelectStation.status === "edit") {
    await editNewTableRow({
      conn,
      table: "EditStopTable",
      column: "stop_id",
      old_stop: SelectStation.stop_id,
      formData: {
        row_id: SelectStation.row_id,
        stop_id: formData.stopId,
        stop_name: formData.name,
        wheelchair_status: formData.wheelchair || null,
        stop_lat: parseFloat(formData.lat),
        stop_lon: parseFloat(formData.lon),
        location_type_name: formData.location_type_name,
        parent_station: formData.parent_station || null,
        level_id: formData.level_id || null,
        status: "edit",
      },
    })
  }
}

const mutationAddStationFnWrites = async ({ conn, formData }) => {
  await insertTableRow({
    conn,
    table: "EditStopTable",
    formData: {
      row_id: `edit_${formData.stopId}`,
      stop_id: formData.stopId,
      stop_name: formData.name,
      wheelchair_status: formData.wheelchair || null,
      stop_lat: parseFloat(formData.lat),
      stop_lon: parseFloat(formData.lon),
      location_type_name: formData.location_type_name,
      parent_station: formData.parent_station || null,
      level_id: formData.level_id || null,
      status: "new",
    },
  })
}

const mutationExportFnWrites = async ({
  conn,
  mutateType,
  SelectStation,
  selectedRow,
  TableName,
  tableName,
  rowIdField = "stop_id",
}: {
  conn: any
  mutateType: string
  SelectStation?: any
  selectedRow?: any
  TableName?: string
  tableName?: string
  rowIdField?: string
}) => {
  const rowToRevert = selectedRow ?? SelectStation
  const targetTable = tableName ?? TableName

  if (mutateType === "row") {
    await deleteEditRow({
      conn,
      table: targetTable,
      column: rowIdField,
      formData: {
        [rowIdField]: rowToRevert?.[rowIdField],
      },
    })
  }
  if (mutateType === "table") {
    await truncateTable({
      conn,
      table: targetTable,
    })
  }
  // Refresh materialized tables affected by this edit table
  const toRefresh = EDIT_TABLE_TO_MATERIALIZED[targetTable] || []
  for (const t of toRefresh) {
    await refreshMaterializedTable(conn, t)
  }
}

const mutationUpgradeToStationFnWrites = async ({ conn, SelectStation }) => {
  if (SelectStation?.location_type_name !== "Stop") {
    throw new Error(
      `Only stops with type 'Stop' can be upgraded to stations. Current type: ${SelectStation?.location_type_name}`,
    )
  }

  if (!SelectStation?.stop_lat || !SelectStation?.stop_lon) {
    throw new Error("Stop must have valid coordinates (latitude and longitude) to be upgraded")
  }

  if (SelectStation?.status === "new edit" || SelectStation?.status === "new") {
    await editNewTableRow({
      conn,
      table: "EditStopTable",
      column: "row_id",
      old_stop: SelectStation.row_id,
      formData: {
        row_id: SelectStation.row_id,
        stop_id: SelectStation.stop_id,
        stop_name: SelectStation.stop_name,
        wheelchair_status: SelectStation.wheelchair_status,
        stop_lat: SelectStation.stop_lat,
        stop_lon: SelectStation.stop_lon,
        location_type_name: "Station",
        parent_station: null,
        status: SelectStation.status,
      },
    })
  } else if (SelectStation?.status === "edit") {
    try {
      const originalQuery = `
                SELECT * FROM StopsView
                WHERE stop_id = ${formatSqlValue(SelectStation.stop_id)} AND status = ''
            `
      const originalResult = await conn
        .query(originalQuery)
        .then((result) => result.toArray().map((row: any) => row.toJSON()))

      if (originalResult.length > 0) {
        const original = originalResult[0]

        const normalizeParent = (val: any) => {
          if (val === null || val === "" || val === undefined) return null
          return val
        }

        const matchesOriginal =
          original.stop_name === SelectStation.stop_name &&
          original.wheelchair_status === SelectStation.wheelchair_status &&
          parseFloat(original.stop_lat) === parseFloat(SelectStation.stop_lat) &&
          parseFloat(original.stop_lon) === parseFloat(SelectStation.stop_lon) &&
          original.location_type_name === "Station" &&
          normalizeParent(original.parent_station) === null

        if (matchesOriginal) {
          await deleteEditRow({
            conn,
            table: "EditStopTable",
            formData: {
              stop_id: SelectStation.stop_id,
            },
          })
          return
        }
      }
    } catch (error) {
      logger.warn("Could not check original state, proceeding with edit:", error)
    }

    await editNewTableRow({
      conn,
      table: "EditStopTable",
      old_stop: SelectStation.row_id,
      column: "row_id",
      formData: {
        row_id: SelectStation.row_id,
        stop_id: SelectStation.stop_id,
        stop_name: SelectStation.stop_name,
        wheelchair_status: SelectStation.wheelchair_status,
        stop_lat: SelectStation.stop_lat,
        stop_lon: SelectStation.stop_lon,
        location_type_name: "Station",
        parent_station: null,
        status: "edit",
      },
    })
  } else if (SelectStation.status === "") {
    await editTableRow({
      conn,
      table: "EditStopTable",
      column: "row_id",
      formData: {
        row_id: SelectStation.row_id,
        stop_id: SelectStation.stop_id,
        stop_name: SelectStation.stop_name,
        wheelchair_status: SelectStation.wheelchair_status || null,
        stop_lat: SelectStation.stop_lat,
        stop_lon: SelectStation.stop_lon,
        location_type_name: "Station",
        parent_station: null,
        status: "edit",
      },
    })
  }
}

const mutationDowngradeToStopFnWrites = async ({ conn, SelectStation }) => {
  if (SelectStation?.location_type_name !== "Station") {
    throw new Error(
      `Only stations with type 'Station' can be downgraded to stops. Current type: ${SelectStation?.location_type_name}`,
    )
  }

  if (!SelectStation?.stop_lat || !SelectStation?.stop_lon) {
    throw new Error("Station must have valid coordinates (latitude and longitude) to be downgraded")
  }

  const childStopsQuery = `
        SELECT * FROM StopsView
        WHERE parent_station = ${formatSqlValue(SelectStation.stop_id)}
    `
  const childStops = await conn
    .query(childStopsQuery)
    .then((result) => result.toArray().map((row: any) => row.toJSON()))

  for (const child of childStops) {
    if (!child.stop_lat || !child.stop_lon) {
      logger.warn(`Skipping child stop ${child.stop_id} - missing coordinates`)
      continue
    }

    if (child.status === "new edit" || child.status === "new") {
      await editNewTableRow({
        conn,
        table: "EditStopTable",
        column: "row_id",
        old_stop: child.row_id,
        formData: {
          row_id: child.row_id,
          stop_id: child.stop_id,
          stop_name: child.stop_name,
          wheelchair_status: child.wheelchair_status,
          stop_lat: child.stop_lat,
          stop_lon: child.stop_lon,
          location_type_name: child.location_type_name,
          parent_station: null,
          status: child.status,
        },
      })
    } else if (child.status === "edit") {
      try {
        const originalChildQuery = `
                    SELECT * FROM StopsView
                    WHERE stop_id = ${formatSqlValue(child.stop_id)} AND status = ''
                `
        const originalChildResult = await conn
          .query(originalChildQuery)
          .then((result) => result.toArray().map((row: any) => row.toJSON()))

        if (originalChildResult.length > 0) {
          const originalChild = originalChildResult[0]
          const normalizeParent = (val: any) => {
            if (val === null || val === "" || val === undefined) return null
            return val
          }

          const matchesOriginal =
            originalChild.stop_name === child.stop_name &&
            originalChild.wheelchair_status === child.wheelchair_status &&
            parseFloat(originalChild.stop_lat) === parseFloat(child.stop_lat) &&
            parseFloat(originalChild.stop_lon) === parseFloat(child.stop_lon) &&
            originalChild.location_type_name === child.location_type_name &&
            normalizeParent(originalChild.parent_station) === null

          if (matchesOriginal) {
            await deleteEditRow({
              conn,
              table: "EditStopTable",
              formData: {
                stop_id: child.stop_id,
              },
            })
            continue
          }
        }
      } catch (error) {
        logger.warn("Could not check child original state, proceeding with edit:", error)
      }

      await editNewTableRow({
        conn,
        table: "EditStopTable",
        old_stop: child.row_id,
        column: "row_id",
        formData: {
          row_id: child.row_id,
          stop_id: child.stop_id,
          stop_name: child.stop_name,
          wheelchair_status: child.wheelchair_status,
          stop_lat: child.stop_lat,
          stop_lon: child.stop_lon,
          location_type_name: child.location_type_name,
          parent_station: null,
          status: "edit",
        },
      })
    } else if (child.status === "") {
      await editTableRow({
        conn,
        table: "EditStopTable",
        column: "row_id",
        formData: {
          row_id: child.row_id,
          stop_id: child.stop_id,
          stop_name: child.stop_name,
          wheelchair_status: child.wheelchair_status || null,
          stop_lat: child.stop_lat,
          stop_lon: child.stop_lon,
          location_type_name: child.location_type_name,
          parent_station: null,
          status: "edit",
        },
      })
    }
  }

  if (SelectStation?.status === "new edit" || SelectStation?.status === "new") {
    await editNewTableRow({
      conn,
      table: "EditStopTable",
      column: "row_id",
      old_stop: SelectStation.row_id,
      formData: {
        row_id: SelectStation.row_id,
        stop_id: SelectStation.stop_id,
        stop_name: SelectStation.stop_name,
        wheelchair_status: SelectStation.wheelchair_status,
        stop_lat: SelectStation.stop_lat,
        stop_lon: SelectStation.stop_lon,
        location_type_name: "Stop",
        parent_station: null,
        status: SelectStation.status,
      },
    })
  } else if (SelectStation?.status === "edit") {
    try {
      const originalQuery = `
                SELECT * FROM StopsView
                WHERE stop_id = ${formatSqlValue(SelectStation.stop_id)} AND status = ''
            `
      const originalResult = await conn
        .query(originalQuery)
        .then((result) => result.toArray().map((row: any) => row.toJSON()))

      if (originalResult.length > 0) {
        const original = originalResult[0]

        const normalizeParent = (val: any) => {
          if (val === null || val === "" || val === undefined) return null
          return val
        }

        const matchesOriginal =
          original.stop_name === SelectStation.stop_name &&
          original.wheelchair_status === SelectStation.wheelchair_status &&
          parseFloat(original.stop_lat) === parseFloat(SelectStation.stop_lat) &&
          parseFloat(original.stop_lon) === parseFloat(SelectStation.stop_lon) &&
          (original.location_type_name === "Stop" ||
            original.location_type_name === "Platform" ||
            original.location_type_name === "Entrance/Exit" ||
            original.location_type_name === "Generic Node" ||
            original.location_type_name === "Boarding Area") &&
          normalizeParent(original.parent_station) === null

        if (matchesOriginal) {
          await deleteEditRow({
            conn,
            table: "EditStopTable",
            formData: {
              stop_id: SelectStation.stop_id,
            },
          })
          return
        }
      }
    } catch (error) {
      logger.warn("Could not check original state for downgrade, proceeding with edit:", error)
    }

    await editNewTableRow({
      conn,
      table: "EditStopTable",
      old_stop: SelectStation.row_id,
      column: "row_id",
      formData: {
        row_id: SelectStation.row_id,
        stop_id: SelectStation.stop_id,
        stop_name: SelectStation.stop_name,
        wheelchair_status: SelectStation.wheelchair_status,
        stop_lat: SelectStation.stop_lat,
        stop_lon: SelectStation.stop_lon,
        location_type_name: "Stop",
        parent_station: null,
        status: "edit",
      },
    })
  } else if (SelectStation.status === "") {
    await editTableRow({
      conn,
      table: "EditStopTable",
      column: "row_id",
      formData: {
        row_id: SelectStation.row_id,
        stop_id: SelectStation.stop_id,
        stop_name: SelectStation.stop_name,
        wheelchair_status: SelectStation.wheelchair_status || null,
        stop_lat: SelectStation.stop_lat,
        stop_lon: SelectStation.stop_lon,
        location_type_name: "Stop",
        parent_station: null,
        status: "edit",
      },
    })
  }
}

const mutationDeleteStationFnWrites = async ({ conn, SelectStation }) => {
  if (!SelectStation?.stop_lat || !SelectStation?.stop_lon) {
    throw new Error("Stop/Station must have valid coordinates to be deleted")
  }

  // The station's parts: its children and, below them, theirs (a boarding area's parent is a platform).
  const platformsQuery = `
        WITH RECURSIVE parts AS (
          SELECT * FROM StopsView WHERE parent_station = ${formatSqlValue(SelectStation.stop_id)}
          UNION
          SELECT s.* FROM StopsView s JOIN parts p ON s.parent_station = p.stop_id
        )
        SELECT * FROM parts
    `
  const platforms = await conn
    .query(platformsQuery)
    .then((result) => result.toArray().map((row: any) => row.toJSON()))

  if (SelectStation?.status === "new edit") {
    await deleteEditRow({
      conn,
      table: "EditStopTable",
      formData: {
        stop_id: SelectStation.stop_id,
      },
    })
  } else if (SelectStation?.status === "new") {
    await deleteEditRow({
      conn,
      table: "EditStopTable",
      formData: {
        stop_id: SelectStation.stop_id,
      },
    })
  } else if (SelectStation?.status === "edit") {
    await deleteEditRow({
      conn,
      table: "EditStopTable",
      formData: {
        stop_id: SelectStation.stop_id,
      },
    })

    const originalQuery = `
            SELECT * FROM stops
            WHERE stop_id = ${formatSqlValue(SelectStation.stop_id)}
        `
    const originalResult = await conn
      .query(originalQuery)
      .then((result) => result.toArray().map((row: any) => row.toJSON()))

    if (originalResult.length > 0) {
      const original = originalResult[0]
      await insertTableRow({
        conn,
        table: "EditStopTable",
        formData: {
          row_id: SelectStation.row_id,
          stop_id: original.stop_id,
          stop_name: original.stop_name,
          wheelchair_status: original.wheelchair_boarding || null,
          stop_lat: original.stop_lat,
          stop_lon: original.stop_lon,
          location_type_name: original.location_type,
          parent_station: original.parent_station || null,
          status: "deleted",
        },
      })
    }
  } else if (SelectStation.status === "") {
    await insertTableRow({
      conn,
      table: "EditStopTable",
      formData: {
        row_id: SelectStation.row_id,
        stop_id: SelectStation.stop_id,
        stop_name: SelectStation.stop_name,
        wheelchair_status: SelectStation.wheelchair_status || null,
        stop_lat: SelectStation.stop_lat,
        stop_lon: SelectStation.stop_lon,
        location_type_name: SelectStation.location_type_name,
        parent_station: SelectStation.parent_station || null,
        status: "deleted",
      },
    })
  }

  for (const platform of platforms) {
    if (!platform.stop_lat || !platform.stop_lon) {
      logger.warn(`Skipping platform ${platform.stop_id} - missing coordinates`)
      continue
    }

    if (platform.status === "new edit" || platform.status === "new") {
      await deleteEditRow({
        conn,
        table: "EditStopTable",
        formData: {
          stop_id: platform.stop_id,
        },
      })
    } else if (platform.status === "edit") {
      await deleteEditRow({
        conn,
        table: "EditStopTable",
        formData: {
          stop_id: platform.stop_id,
        },
      })

      const originalPlatformQuery = `
                SELECT * FROM stops
                WHERE stop_id = ${formatSqlValue(platform.stop_id)}
            `
      const originalPlatformResult = await conn
        .query(originalPlatformQuery)
        .then((result) => result.toArray().map((row: any) => row.toJSON()))

      if (originalPlatformResult.length > 0) {
        const original = originalPlatformResult[0]
        await insertTableRow({
          conn,
          table: "EditStopTable",
          formData: {
            row_id: platform.row_id,
            stop_id: original.stop_id,
            stop_name: original.stop_name,
            wheelchair_status: original.wheelchair_boarding || null,
            stop_lat: original.stop_lat,
            stop_lon: original.stop_lon,
            location_type_name: original.location_type,
            parent_station: original.parent_station || null,
            status: "deleted",
          },
        })
      }
    } else if (platform.status === "") {
      await insertTableRow({
        conn,
        table: "EditStopTable",
        formData: {
          row_id: platform.row_id,
          stop_id: platform.stop_id,
          stop_name: platform.stop_name,
          wheelchair_status: platform.wheelchair_status || null,
          stop_lat: platform.stop_lat,
          stop_lon: platform.stop_lon,
          location_type_name: platform.location_type_name,
          parent_station: platform.parent_station || null,
          status: "deleted",
        },
      })
    }
  }

  // Their pathways go with them (a pathway to a deleted stop is a foreign_key_violation).
  await deletePathwaysOfStopsCascade(conn, [
    SelectStation.stop_id,
    ...platforms
      .filter((platform: any) => platform.stop_lat && platform.stop_lon)
      .map((platform: any) => platform.stop_id),
  ])
}

const deleteStopWrites = async ({ conn, SelectStop }) => {
  const stopStatus = SelectStop?.status ?? ""
  const stopFormData = {
    row_id: SelectStop.row_id,
    stop_id: SelectStop.stop_id,
    stop_name: SelectStop.stop_name ?? SelectStop.stop_id ?? "",
    wheelchair_status: SelectStop.wheelchair_status ?? null,
    stop_lat: Number.isFinite(Number(SelectStop.stop_lat)) ? Number(SelectStop.stop_lat) : 0,
    stop_lon: Number.isFinite(Number(SelectStop.stop_lon)) ? Number(SelectStop.stop_lon) : 0,
    location_type_name: SelectStop.location_type_name ?? null,
    parent_station: SelectStop.parent_station || null,
    status: "deleted",
  }

  if (stopStatus === "deleted") {
    return
  }
  await deleteStopRows({ conn, SelectStop, stopStatus, stopFormData })
  // Its pathways go with it (a pathway to a deleted stop is a foreign_key_violation).
  await deletePathwaysOfStopsCascade(conn, [SelectStop.stop_id])
}

const deleteStopRows = async ({ conn, SelectStop, stopStatus, stopFormData }: any) => {
  if (stopStatus === "new" || stopStatus === "new edit") {
    // If it's a new stop, just remove it from the edit table
    await deleteEditRow({
      conn,
      table: "EditStopTable",
      formData: {
        stop_id: SelectStop.stop_id,
      },
    })
  } else if (stopStatus === "edit") {
    // If it's an edited stop, change status to deleted
    await editNewTableRow({
      conn,
      table: "EditStopTable",
      column: "row_id",
      old_stop: SelectStop.row_id,
      formData: stopFormData,
    })
  } else {
    // If it's an original stop, mark as deleted in edit table
    await insertTableRow({
      conn,
      table: "EditStopTable",
      formData: stopFormData,
    })
  }
}

// The saves above, each rechecking the stored validation for the stops it touched (old and new id,
// old and new parent; the recheck adds the stations' families, see gtfs-validation/recheck.ts).
export const mutationEditStationFn = (props: { conn: any; formData: any; SelectStation: any }) =>
  withRecheck(
    props.conn,
    {
      stops: [
        props.SelectStation?.stop_id,
        props.formData?.stopId,
        props.SelectStation?.parent_station,
        props.formData?.parent_station,
      ],
    },
    () => mutationEditStationFnWrites(props),
  )

export const mutationAddStationFn = (props: { conn: any; formData: any }) =>
  withRecheck(props.conn, { stops: [props.formData?.stopId, props.formData?.parent_station] }, () =>
    mutationAddStationFnWrites(props),
  )

// Reverting one row or a whole Edit table: the seeds are the edited rows being reverted.
export const mutationExportFn = async (props: Parameters<typeof mutationExportFnWrites>[0]) => {
  const rowToRevert = props.selectedRow ?? props.SelectStation
  const targetTable = props.tableName ?? props.TableName ?? ""
  const rowIdField = props.rowIdField ?? "stop_id"
  const seeds = await editTableSeeds(
    props.conn,
    targetTable,
    props.mutateType === "row"
      ? { column: rowIdField, value: rowToRevert?.[rowIdField] }
      : undefined,
  )
  const pending = await recheckBefore(props.conn, seeds)
  await mutationExportFnWrites(props)
  await recheckAfterSave(pending)
}

export const mutationUpgradeToStationFn = (props: { conn: any; SelectStation: any }) =>
  withRecheck(
    props.conn,
    { stops: [props.SelectStation?.stop_id, props.SelectStation?.parent_station] },
    () => mutationUpgradeToStationFnWrites(props),
  )

export const mutationDowngradeToStopFn = (props: { conn: any; SelectStation: any }) =>
  withRecheck(props.conn, { stops: [props.SelectStation?.stop_id] }, () =>
    mutationDowngradeToStopFnWrites(props),
  )

// A deleted stop or station takes its parts and their pathways with it: they are seeds too (the
// stations at the other ends of those pathways lose one).
export const mutationDeleteStationFn = async (props: { conn: any; SelectStation: any }) =>
  withRecheck(
    props.conn,
    await stopDeleteSeeds(
      props.conn,
      [props.SelectStation?.stop_id],
      [props.SelectStation?.parent_station],
    ),
    () => mutationDeleteStationFnWrites(props),
  )

export const deleteStop = async (props: { conn: any; SelectStop: any }) =>
  withRecheck(
    props.conn,
    await stopDeleteSeeds(
      props.conn,
      [props.SelectStop?.stop_id],
      [props.SelectStop?.parent_station],
    ),
    () => deleteStopWrites(props),
  )

// Reverting several edited rows at once (the Export page's grouped changes): one recheck for all.
export const revertEditRows = async (
  conn: any,
  targets: readonly { table: string; field: string; value: unknown }[],
) => {
  const seeds: Record<string, (string | null | undefined)[]> = {}
  for (const target of targets) {
    const found = await editTableSeeds(conn, target.table, {
      column: target.field,
      value: target.value,
    })
    for (const [key, ids] of Object.entries(found)) seeds[key] = [...(seeds[key] ?? []), ...ids]
  }
  const pending = await recheckBefore(conn, seeds)
  for (const target of targets) {
    await mutationExportFnWrites({
      conn,
      mutateType: "row",
      selectedRow: { [target.field]: target.value },
      tableName: target.table,
      rowIdField: target.field,
    })
  }
  await recheckAfterSave(pending)
}
