const mongoose = require("mongoose");
const { Readable } = require("stream");

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_IMAGES = 5;

function bucket(bucketName = "assignmentImages") {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName,
  });
}

function validImage(file) {
  const bytes = file.data;
  if (file.mimetype === "image/png") {
    return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (file.mimetype === "image/jpeg") {
    return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  }
  if (file.mimetype === "image/gif") {
    return ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6));
  }
  if (file.mimetype === "image/webp") {
    return bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP";
  }
  return false;
}

function imagesFromRequest(req) {
  const files = req.files?.images;
  const images = files ? (Array.isArray(files) ? files : [files]) : [];
  if (images.length > MAX_IMAGES) {
    throw new Error(`Choose up to ${MAX_IMAGES} images per upload.`);
  }
  for (const image of images) {
    if (image.size > MAX_IMAGE_SIZE || !validImage(image)) {
      throw new Error("Images must be PNG, JPEG, GIF, or WebP files up to 5 MB each.");
    }
  }
  return images;
}

async function saveImage(file, bucketName = "assignmentImages") {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "image";
  const upload = bucket(bucketName).openUploadStream(safeName, {
    contentType: file.mimetype,
    metadata: { contentType: file.mimetype },
  });
  await new Promise((resolve, reject) => {
    Readable.from(file.data).pipe(upload).on("finish", resolve).on("error", reject);
  });
  return {
    fileId: upload.id.toString(),
    filename: safeName,
    contentType: file.mimetype,
    size: file.size,
  };
}

async function removeImages(attachments, bucketName = "assignmentImages") {
  for (const image of attachments) {
    try {
      await bucket(bucketName).delete(new mongoose.Types.ObjectId(image.fileId));
    } catch (error) {
      if (error.code !== "ENOENT" && error.name !== "GridFSFileNotFound") {
        console.error("Could not remove assignment image", error);
      }
    }
  }
}

module.exports = { bucket, imagesFromRequest, saveImage, removeImages, MAX_IMAGE_SIZE };
