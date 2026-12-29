/** The Russian dictionary, one file per area of the app so areas can be edited apart. Later files win. */
import type { Dictionary } from '..';
import shell from './shell';
import focus from './focus';
import study from './study';
import spots from './spots';
import ranges from './ranges';
import sessions from './sessions';
import results from './results';
import money from './money';
import hands from './hands';
import reports_ui from './reports-ui';
import reports_model from './reports-model';
import stats from './stats';
import openStats from './open-stats';
import statsReading from './stats-reading';
import players from './players';
import opponents from './opponents';
import fieldComposition from './field-composition';
import fieldBets from './field-bets';
import fieldShowdowns from './field-showdowns';
import fieldShoves from './field-shoves';
import fieldNames from './field-names';
import fieldSeats from './field-seats';
import config from './config';
import data from './data';
import server from './server';
import feedback from './feedback';

const entries: Dictionary = {
  ...shell,
  ...focus,
  ...study,
  ...spots,
  ...ranges,
  ...sessions,
  ...results,
  ...money,
  ...hands,
  ...reports_ui,
  ...reports_model,
  ...stats,
  ...statsReading,
  ...openStats,
  ...players,
  ...opponents,
  ...fieldComposition,
  ...fieldBets,
  ...fieldShowdowns,
  ...fieldShoves,
  ...fieldNames,
  ...fieldSeats,
  ...config,
  ...data,
  ...server,
  ...feedback,
};

export default entries;
