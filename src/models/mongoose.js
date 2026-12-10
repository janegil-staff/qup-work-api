// src/models/mongoose.js
// Mongoose with our settings, imported by every model so the settings apply before any
// model is made:
// - fail at once instead of waiting when the database is not connected (bufferCommands);
// - so no collections or indexes are made when a model is defined (autoCreate/autoIndex):
//   with buffering off, Mongoose would try before the connection is open and fail.
//   connectDb() makes them once it is connected.

import mongoose from "mongoose";

mongoose.set("bufferCommands", false);
mongoose.set("autoCreate", false);
mongoose.set("autoIndex", false);
mongoose.set("strictQuery", true);

export default mongoose;
