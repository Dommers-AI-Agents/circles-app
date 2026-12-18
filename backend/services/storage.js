// backend/services/storage.js
const { getStorage } = require('../config/firebase');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const { sniffImageType } = require('../utils/imageSniff');

// What a file is stored as is decided by its BYTES, never by the name the
// client gave it (security audit 2026-12-18): "x.svg+xml" used to be stored
// as image/svg+xml and "x.html" under a .html name, and a stored file is
// served from a link other people open. A picture we recognise gets its real
// type and extension. Anything else is stored as a plain download
// (application/octet-stream, which no browser renders); its name keeps a
// picture extension only when the client's was one.
const EXT_FOR_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/gif': 'gif' };
const PICTURE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif'];

/** Pure: { contentType, ext } for an upload, from its bytes and (only for the name) its filename. */
const storedTypeFor = (buffer, filename) => {
  const seen = sniffImageType(buffer);
  if (seen) return { contentType: seen, ext: EXT_FOR_TYPE[seen] };
  const named = String(filename || '').split('.').pop().toLowerCase();
  return { contentType: 'application/octet-stream', ext: PICTURE_EXTENSIONS.includes(named) ? named : 'bin' };
};

// Upload image to Firebase Storage
const uploadImage = async (base64Data, filename) => {
  try {
    // Remove data URL prefix if present
    const base64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
    
    // Generate unique filename: type and extension from the bytes (see storedTypeFor)
    const buffer = Buffer.from(base64, 'base64');
    const { contentType, ext } = storedTypeFor(buffer, filename);
    const uniqueFilename = `circles/${uuidv4()}.${ext}`;
    
    // Get storage bucket
    const storage = getStorage();
    
    // CRITICAL: Firebase Storage Bucket Configuration
    // The FIREBASE_STORAGE_BUCKET environment variable MUST be set in Cloud Run
    // To fix upload errors, run:
    // gcloud run services update circles-backend --update-env-vars FIREBASE_STORAGE_BUCKET=circles-app-83b67.appspot.com --region us-central1
    // 
    // The bucket name should match your Firebase project ID with .appspot.com suffix
    // Current project ID: circles-app-83b67
    const bucketName = process.env.FIREBASE_STORAGE_BUCKET || 
                      process.env.GCS_BUCKET_NAME || 
                      (process.env.FIREBASE_PROJECT_ID ? `${process.env.FIREBASE_PROJECT_ID}.appspot.com` : null);
    
    if (!bucketName) {
      console.error('Firebase Storage Error: No bucket name configured');
      console.error('Please set one of the following environment variables:');
      console.error('- FIREBASE_STORAGE_BUCKET (e.g., your-project.appspot.com)');
      console.error('- GCS_BUCKET_NAME');
      console.error('- FIREBASE_PROJECT_ID (will use {project-id}.appspot.com)');
      throw new Error('Firebase Storage bucket not configured');
    }
    
    console.log('Using storage bucket:', bucketName);
    
    // Check if storage is initialized properly
    if (!storage || !storage.bucket) {
      console.error('Firebase Storage Error: Storage not properly initialized');
      console.error('Make sure Firebase Admin SDK is initialized with proper credentials');
      throw new Error('Firebase Storage not initialized');
    }
    
    const bucket = storage.bucket(bucketName);
    const file = bucket.file(uniqueFilename);
    
    // Create a write stream
    const stream = file.createWriteStream({
      metadata: {
        contentType,
        metadata: {
          firebaseStorageDownloadTokens: uuidv4() // This makes the file publicly accessible with a token
        }
      },
      resumable: false
    });
    
    // Return a promise that resolves when upload is complete
    return new Promise((resolve, reject) => {
      stream.on('error', (error) => {
        console.error('Stream upload error:', error);
        console.error('Error details:', {
          code: error.code,
          message: error.message,
          statusCode: error.statusCode,
          bucketName: bucketName,
          filename: uniqueFilename
        });
        reject(error);
      });
      
      stream.on('finish', async () => {
        try {
          // Get file metadata to retrieve the download token
          const [metadata] = await file.getMetadata();
          const downloadToken = metadata.metadata?.firebaseStorageDownloadTokens;
          
          // Construct the public URL with the download token
          // This format works for both .firebasestorage.app and .appspot.com domains
          const publicUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(uniqueFilename)}?alt=media&token=${downloadToken}`;
          
          console.log('File uploaded successfully:', publicUrl);
          console.log('Storage bucket:', bucket.name);
          console.log('File path:', uniqueFilename);
          
          resolve(publicUrl);
        } catch (error) {
          console.error('Error getting file metadata:', error);
          console.error('Error details:', {
            code: error.code,
            message: error.message,
            statusCode: error.statusCode,
            bucketName: bucketName,
            filename: uniqueFilename
          });
          reject(error);
        }
      });
      
      // Write the buffer to the stream
      stream.end(buffer);
    });
  } catch (error) {
    console.error('Error uploading image:', error);
    throw error;
  }
};

// Delete image from Firebase Storage
const deleteImage = async (imageUrl) => {
  try {
    if (!imageUrl || (!imageUrl.includes('firebasestorage.googleapis.com') && !imageUrl.includes('storage.googleapis.com'))) {
      return; // Not a Firebase Storage URL
    }
    
    let filename;
    
    // Handle new Firebase Storage URL format
    if (imageUrl.includes('firebasestorage.googleapis.com')) {
      // Extract filename from URL like: https://firebasestorage.googleapis.com/v0/b/bucket/o/circles%2Ffilename.jpg?alt=media
      const match = imageUrl.match(/\/o\/(.+?)\?/);
      if (match) {
        filename = decodeURIComponent(match[1]);
      }
    } else if (imageUrl.includes('storage.googleapis.com')) {
      // Handle storage.googleapis.com format
      // Extract filename from URL like: https://storage.googleapis.com/bucket-name/path/to/file.jpg
      const match = imageUrl.match(/storage\.googleapis\.com\/[^\/]+\/(.+)$/);
      if (match) {
        filename = match[1];
      }
    }
    
    if (!filename) {
      console.error('Could not extract filename from URL:', imageUrl);
      return;
    }
    
    // Get storage bucket
    const storage = getStorage();
    const bucketName = process.env.FIREBASE_STORAGE_BUCKET || `${process.env.FIREBASE_PROJECT_ID}.appspot.com`;
    const bucket = storage.bucket(bucketName);
    const file = bucket.file(filename);
    
    // Delete the file
    await file.delete();
    console.log('File deleted successfully:', filename);
  } catch (error) {
    console.error('Error deleting image:', error);
    // Don't throw error for deletion failures - it's not critical
  }
};

// Download image from URL and upload to Firebase Storage
const downloadAndUploadImage = async (imageUrl, filename = null) => {
  try {
    console.log('📥 Downloading image from URL:', imageUrl);
    
    // Download the image
    const response = await axios.get(imageUrl, {
      responseType: 'arraybuffer',
      timeout: 30000, // 30 second timeout
      maxContentLength: 10 * 1024 * 1024, // 10MB max
      headers: {
        'User-Agent': 'Circles-App/1.0'
      }
    });
    
    // Convert to base64
    const base64 = Buffer.from(response.data, 'binary').toString('base64');
    
    // Determine filename
    if (!filename) {
      // Try to extract extension from URL or content-type
      let ext = 'jpg';
      if (response.headers['content-type']) {
        const contentType = response.headers['content-type'];
        if (contentType.includes('png')) ext = 'png';
        else if (contentType.includes('gif')) ext = 'gif';
        else if (contentType.includes('webp')) ext = 'webp';
      }
      filename = `place-photo-${uuidv4()}.${ext}`;
    }
    
    // Upload to Firebase Storage
    const firebaseUrl = await uploadImage(base64, filename);
    console.log('✅ Image uploaded to Firebase:', firebaseUrl);
    
    return firebaseUrl;
  } catch (error) {
    console.error('Error downloading and uploading image:', error);
    if (error.response) {
      console.error('Response status:', error.response.status);
      console.error('Response headers:', error.response.headers);
    }
    throw error;
  }
};

// Download multiple images and upload to Firebase
const downloadAndUploadMultipleImages = async (imageUrls) => {
  const uploadedUrls = [];
  const errors = [];
  
  for (const imageUrl of imageUrls) {
    try {
      const firebaseUrl = await downloadAndUploadImage(imageUrl);
      uploadedUrls.push(firebaseUrl);
    } catch (error) {
      console.error(`Failed to process image ${imageUrl}:`, error.message);
      errors.push({ url: imageUrl, error: error.message });
    }
  }
  
  return { uploadedUrls, errors };
};

module.exports = {
  storedTypeFor,
  uploadImage,
  deleteImage,
  downloadAndUploadImage,
  downloadAndUploadMultipleImages
};