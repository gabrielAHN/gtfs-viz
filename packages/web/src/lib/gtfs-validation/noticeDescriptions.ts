// One line per notice code: what the rule checks, for the Validation page's notice panel. The app
// had no notice catalogue, so these are written from the MobilityData GTFS validator's rule
// documentation (the gtfs DuckDB extension reports the same codes). A code missing here (a newer
// extension) shows its title alone.
export const NOTICE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  bidirectional_exit_gate:
    "An exit gate (pathway_mode 7) must be one-way: is_bidirectional must be 0.",
  big_gap_in_service: "The service has no day of service for a long stretch between two dates.",
  block_trips_with_overlapping_stop_times:
    "Two trips of the same block run on a common day and their stop times overlap.",
  child_stop_far_from_parent_station: "A stop is far from its parent station.",
  child_stop_too_far_from_parent_station: "A stop is too far from its parent station.",
  csv_parsing_failed: "A line of the file could not be read as CSV.",
  decreasing_or_equal_stop_time_distance:
    "shape_dist_traveled must increase along a trip's stop times.",
  decreasing_shape_distance: "shape_dist_traveled must increase along a shape's points.",
  duplicate_key: "Two rows have the same key: each key may appear once in its file.",
  duplicate_route_name: "Two routes of the same agency and type have the same names.",
  duplicate_trips: "Two trips have the same route, service and stop times.",
  duplicated_column: "The file's header names the same column twice.",
  empty_column_name: "A column of the file's header has no name.",
  empty_file: "The file has no rows.",
  empty_required_file: "A required file has no rows.",
  empty_row: "A row of the file is empty.",
  equal_shape_distance_diff_coordinates:
    "Two consecutive shape points have the same shape_dist_traveled but different coordinates.",
  equal_shape_distance_diff_coordinates_distance_below_threshold:
    "Two consecutive shape points have the same shape_dist_traveled and coordinates a short distance apart.",
  equal_shape_distance_same_coordinates:
    "Two consecutive shape points have the same shape_dist_traveled and the same coordinates.",
  expired_calendar: "The service has no day of service on or after the validation date.",
  fast_travel_between_consecutive_stops:
    "A vehicle would travel unrealistically fast between two consecutive stops.",
  fast_travel_between_far_stops: "A vehicle would travel unrealistically fast between two stops.",
  forbidden_arrival_or_departure_time:
    "A stop time with a pickup/drop-off window may not have an arrival or departure time.",
  forbidden_continuous_pickup_drop_off:
    "continuous_pickup or continuous_drop_off is set on a route whose trip has a pickup/drop-off window.",
  forbidden_drop_off_type:
    "drop_off_type 0 (regular) is forbidden on a stop time with a pickup/drop-off window.",
  forbidden_geography_id:
    "A stop time may name only one of stop_id, location_group_id and location_id.",
  forbidden_pickup_type:
    "pickup_type 0 or 3 is forbidden on a stop time with a pickup/drop-off window.",
  forbidden_shape_dist_traveled:
    "shape_dist_traveled is forbidden on a stop time with a pickup/drop-off window.",
  foreign_key_violation: "A value refers to a row that does not exist in another file.",
  inconsistent_route_type_for_block_id: "Trips of one block belong to routes of different types.",
  invalid_character: "A value holds a character that is not allowed.",
  invalid_color: "A colour must be six hexadecimal digits (RRGGBB).",
  invalid_date: "A date must be a real day written YYYYMMDD.",
  invalid_float: "A value must be a decimal number.",
  invalid_integer: "A value must be a whole number.",
  invalid_line_ending: "Each line of the file must end with CRLF or LF.",
  invalid_pickup_drop_off_window: "A pickup/drop-off window must end after it starts.",
  invalid_row_length: "A row has a different number of values than the header has columns.",
  invalid_time: "A time must be written H:MM:SS or HH:MM:SS.",
  invalid_timezone: "A timezone must be a TZ database name, such as America/New_York.",
  invalid_url: "A URL must be a full web address.",
  irrelevant_max_slope_set_for_pathway_mode:
    "max_slope applies only to walkways and moving sidewalks.",
  leading_or_trailing_whitespaces: "A value starts or ends with spaces.",
  location_with_unexpected_stop_time: "A stop time refers to a station or an entrance, not a stop.",
  location_without_parent_station:
    "An entrance, a generic node or a boarding area must have a parent station.",
  missing_bike_allowance: "A ferry trip should say whether bikes are allowed (bikes_allowed).",
  missing_calendar_and_calendar_date_files:
    "The feed has neither calendar.txt nor calendar_dates.txt.",
  missing_pickup_or_drop_off_window: "A pickup/drop-off window needs both its start and its end.",
  missing_recommended_field: "A recommended field has no value.",
  missing_recommended_file: "A recommended file is missing from the feed.",
  missing_required_column: "A required column is missing from the file's header.",
  missing_required_field: "A required field has no value.",
  missing_required_file: "A required file is missing from the feed.",
  missing_stop_name: "A stop must have a stop_name.",
  missing_stop_times_record:
    "A trip that serves a location or location group has no stop times for it.",
  missing_timepoint_value: "A stop time has times but no timepoint value.",
  missing_trip_edge: "A trip's first and last stop times must have arrival and departure times.",
  mixed_case_recommended_field: "A name should be written in mixed case.",
  new_line_in_value: "A value holds a line break.",
  non_ascii_or_non_printable_char: "An id holds a character that is not ASCII or not printable.",
  number_out_of_range: "A number is outside the range its field allows.",
  parent_station_missing_timezone: "A stop has its own timezone but its parent station has none.",
  pathway_dangling_generic_node:
    "A generic node is reached by a single pathway, so it leads nowhere.",
  pathway_loop: "A pathway starts and ends at the same location.",
  pathway_to_platform_with_boarding_areas:
    "A pathway ends at a platform that has boarding areas: it should end at a boarding area.",
  pathway_to_stop_with_access_outside_of_station_pathways:
    "A pathway reaches a stop whose stop_access says it is reached from outside the station.",
  pathway_to_wrong_location_type: "A pathway ends at a station: pathways join locations inside it.",
  pathway_unreachable_location: "No pathway reaches this location from an entrance or to an exit.",
  platform_without_parent_station: "A platform (with a platform_code) has no parent station.",
  point_near_origin: "A point is close to latitude 0, longitude 0.",
  point_near_pole: "A point is close to the North or South Pole.",
  route_both_short_and_long_name_missing:
    "A route must have a route_short_name or a route_long_name.",
  route_color_contrast: "The route's colour and its text colour do not contrast enough.",
  route_long_name_contains_short_name: "The route's long name contains its short name.",
  route_short_name_too_long: "A route's short name should be short (at most 12 characters).",
  same_name_and_description_for_route:
    "The route's description repeats its name: it should add information.",
  same_name_and_description_for_stop:
    "The stop's description repeats its name: it should add information.",
  same_stop_and_route_url: "A stop has the same URL as a route.",
  service_extends_far_in_the_future: "The service runs more than a year after the validation date.",
  service_has_no_active_day_of_the_week:
    "The service's calendar.txt row runs on no day of the week.",
  single_shape_point: "A shape has only one point.",
  start_and_end_range_equal: "A range ends where it starts.",
  start_and_end_range_out_of_order: "A range ends before it starts.",
  station_with_parent_station: "A station may not have a parent station.",
  stations_too_close: "Two stations are very close to each other.",
  stop_access_specified_for_incorrect_location: "stop_access applies only to stops and platforms.",
  stop_access_specified_for_stop_with_no_parent_station:
    "stop_access applies only to a stop with a parent station.",
  stop_has_too_many_matches_for_shape: "A stop matches its trip's shape in too many places.",
  stop_time_timepoint_without_times: "A stop time marked as a timepoint has no times.",
  stop_time_with_arrival_before_previous_departure_time:
    "A stop time arrives before the previous stop time departs.",
  stop_time_with_only_arrival_or_departure_time:
    "A stop time has an arrival time or a departure time, not both.",
  stop_too_close_to_non_parent_station: "A stop is very close to a station that is not its parent.",
  stop_too_far_from_shape: "A stop is too far from its trip's shape.",
  stop_too_far_from_shape_using_user_distance:
    "A stop is too far from the point of the shape its shape_dist_traveled names.",
  stop_without_location: "A stop must have a latitude and a longitude.",
  stop_without_stop_time: "No trip stops at this stop.",
  stops_match_shape_out_of_order: "Two stops match the trip's shape in the wrong order.",
  stops_too_close: "Two stops are very close to each other.",
  too_many_consecutive_stop_times_with_same_time:
    "Too many consecutive stop times of a trip have the same time.",
  trip_distance_exceeds_shape_distance:
    "The trip's shape_dist_traveled goes beyond the end of its shape.",
  trip_distance_exceeds_shape_distance_below_threshold:
    "The trip's shape_dist_traveled goes a little beyond the end of its shape.",
  trip_headsign_matches_intermediate_stop:
    "The trip's headsign names a stop in the middle of the trip, not its destination.",
  trip_with_shape_dist_traveled_but_no_shape_distances:
    "The trip's stop times have shape_dist_traveled but its shape has none.",
  unexpected_enum_value: "A value is not one of the values its field allows.",
  unknown_column: "The file has a column GTFS does not define.",
  unsorted_stop_times: "A trip's stop times are not in stop_sequence order.",
  unusable_trip: "A trip must have at least two stop times.",
  unused_shape: "No trip uses this shape.",
  unused_station: "No stop or platform belongs to this station.",
  unused_trip: "A trip has no stop times.",
  wrong_parent_location_type: "A stop's parent has the wrong location type.",
}

export const noticeDescription = (code: string): string | null => NOTICE_DESCRIPTIONS[code] ?? null
