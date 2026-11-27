const MAX_PHOTO_BYTES = 1024 * 1024;
const GENDERS = new Set(['female', 'male', 'other', 'prefer_not_to_say']);
const INDIA_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function birthDateError(dateOfBirth, now = new Date()) {
  if (!validDate(dateOfBirth)) return 'Enter a valid date of birth.';
  const { year, month, day } = Object.fromEntries(INDIA_DATE.formatToParts(now).map(({ type, value }) => [type, value]));
  if (dateOfBirth > `${Number(year) - 18}-${month}-${day}`) return 'You must be 18 or older to use Sukoon.';
}

function parsePhoto(photo) {
  const { contentType, base64 } = photo ?? {};
  if (typeof base64 !== 'string' || base64.length > 4 * Math.ceil(MAX_PHOTO_BYTES / 3) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;

  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_PHOTO_BYTES || bytes.toString('base64') !== base64) return null;

  const isJpeg = contentType === 'image/jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
  const isPng = contentType === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const isWebp = contentType === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP';
  return isJpeg || isPng || isWebp ? { contentType, bytes } : null;
}

export function validateSignup(role, body = {}, now = new Date()) {
  const fullName = text(body.fullName).replace(/ +/g, ' ');
  const email = text(body.email).toLowerCase();
  const phone = text(body.phone);
  const dateOfBirth = text(body.dateOfBirth);
  const gender = text(body.gender);
  const errors = {};

  if (fullName.length < 2 || fullName.length > 100 || !/^\p{L}[\p{L}\p{M}]*(?: [\p{L}][\p{L}\p{M}]*)*$/u.test(fullName)) {
    errors.fullName = 'Enter a name with 2 to 100 letters and spaces.';
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) {
    errors.email = 'Enter a valid email address.';
  }
  if (!/^\+91[6-9]\d{9}$/.test(phone)) {
    errors.phone = 'Enter a valid Indian mobile number in +91 format.';
  }

  const dateError = birthDateError(dateOfBirth, now);
  if (dateError) errors.dateOfBirth = dateError;

  if (!GENDERS.has(gender)) errors.gender = 'Select a gender option.';

  let photo = null;
  if (body.photo != null) {
    photo = parsePhoto(body.photo);
    if (!photo) errors.photo = 'Upload a JPEG, PNG, or WebP photo up to 1 MB.';
  } else if (role === 'listener') {
    errors.photo = 'Add a profile photo to continue.';
  }

  return { errors, profile: { fullName, email, phone, dateOfBirth, gender, photo } };
}
