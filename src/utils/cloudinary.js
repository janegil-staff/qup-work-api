// src/utils/cloudinary.js
// Signed uploads to Cloudinary, without the SDK: the phone uploads the photo straight to
// Cloudinary with a signature from us, so images never pass through the API.
// https://cloudinary.com/documentation/authentication_signatures

import crypto from "node:crypto";
import { env } from "../config/env.js";

export const cloudinaryReady = () => Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

/** Cloudinary's signature: the parameters sorted by name as a=1&b=2, then the secret, SHA-1 in hex. */
export function signParams(params, secret = env.CLOUDINARY_API_SECRET) {
  const text = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(text + secret).digest("hex");
}

/**
 * What the phone needs to upload one photo into `folder`. Valid for about an hour (Cloudinary's rule).
 * The phone posts the file with these fields to `uploadUrl` as multipart/form-data.
 */
export function uploadSignature(folder, now = Date.now()) {
  const timestamp = Math.floor(now / 1000);
  const params = { folder, timestamp };
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
    fields: { ...params, api_key: env.CLOUDINARY_API_KEY, signature: signParams(params) },
  };
}

/** The image's address; `transform` like "c_fill,w_400,h_400" for a thumbnail. */
export function imageUrl(publicId, transform = "") {
  const t = transform ? `${transform}/` : "";
  return `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/${t}${publicId}`;
}
