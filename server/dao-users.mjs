
/* Data Access Object (DAO) module for accessing users data */

import db from './db.mjs';
import crypto from 'crypto';  // crypto module is used for hashing passwords and verifying TOTP codes

// Returns the user's information given its id. Used at every request to
// rebuild req.user with up-to-date values (the score may change during the session).
const getUserById = (id) => {
  return new Promise((resolve, reject) => {
    const sql = 'SELECT * FROM users WHERE id=?';  // "const" since it cannot be reassigned
    db.get(sql, [id], (err, row) => {
      if (err)
        reject(err);  // reject the promise with the error
      else if (row === undefined)
        resolve({ error: 'User not found.' });
      else {
        // The local strategy looks for "username": we expose the email with that name.
        const user = { id: row.id, username: row.email, name: row.name, secret: row.secret, lastTotpStep: row.lastTotpStep, score: row.score };
        resolve(user);
      }
    });
  });
};

// Salt used to hash the password also when the email does not exist (see getUser).
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');

// Used at log-in time to verify username and password.
const getUser = (email, password) => {
  return new Promise((resolve, reject) => {
    const sql = 'SELECT * FROM users WHERE email=?';
    db.get(sql, [email], (err, row) => {
      if (err)
        return reject(err);

      // The password is hashed even when no user has that email: otherwise the answer for an unknown
      // email would come back much faster, and the response time would reveal which emails are registered.
      const salt = row ? row.salt : DUMMY_SALT;
      // Errors thrown here (e.g. a password that is not a string) would not be caught by the Promise, because
      // this code runs inside a callback: the try turns them into a rejection instead of crashing the server.
      try {
        // Hash comparison is done asynchronously since this is CPU-intensive and we want to avoid blocking the server.
        crypto.scrypt(password, salt, 32, function (err, hashedPassword) {   // hash the provided password with the stored salt and compare it to the stored hash
          if (err)
            return reject(err);  // "return" so that the comparison below never runs on an undefined hash
          if (row === undefined)
            return resolve(false);  // no user found with that email
          if (!crypto.timingSafeEqual(Buffer.from(row.hash, 'hex'), hashedPassword))   // timingSafeEqual is used to prevent timing attacks.
            return resolve(false);
          resolve({ id: row.id, username: row.email, name: row.name, secret: row.secret, lastTotpStep: row.lastTotpStep, score: row.score });
        });
      } catch (err) {
        reject(err);
      }
    });
  });
};

// Stores the last accepted TOTP step, to reject reused or older codes.
// The condition "lastTotpStep < ?" makes check and update a single atomic operation:
// if two requests carry the same code at the same time, only the first one changes the row.
// Resolves true if the step was stored, false if it had already been used.
const updateLastTotpStep = (userId, lastTotpStep) => {
  return new Promise((resolve, reject) => {
    const sql = 'UPDATE users SET lastTotpStep = ? WHERE id = ? AND lastTotpStep < ?';
    db.run(sql, [lastTotpStep, userId, lastTotpStep], function (err) {
      if (err)
        return reject(err);
      resolve(this.changes === 1);
    });
  });
};

// Brings a (negative) score back to zero, after a successful TOTP verification at login.
const resetScore = (userId) => {
  return new Promise((resolve, reject) => {
    const sql = 'UPDATE users SET score = 0 WHERE id = ?';
    db.run(sql, [userId], function (err) {
      if (err)
        reject(err);
      else
        resolve(this.changes);
    });
  });
};

// Records a new TOTP attempt of the user and returns how many attempts they made in the current window.
// A single statement does read, check and write, so parallel requests cannot all read the same
// counter: each one gets its own increasing number. If the window is older than windowMs it restarts at 1.
const registerTotpAttempt = (userId, windowMs) => {
  return new Promise((resolve, reject) => {
    const now = Date.now();
    const sql = `INSERT INTO totpAttempts (userId, attempts, windowStart) VALUES (?, 1, ?)
      ON CONFLICT(userId) DO UPDATE SET
        attempts = CASE WHEN windowStart <= ? THEN 1 ELSE attempts + 1 END,
        windowStart = CASE WHEN windowStart <= ? THEN excluded.windowStart ELSE windowStart END
      RETURNING attempts`;
    db.get(sql, [userId, now, now - windowMs, now - windowMs], (err, row) => {
      if (err)
        return reject(err);
      resolve(row.attempts);
    });
  });
};

// Forgets the attempts of the user, after a successful TOTP verification.
const clearTotpAttempts = (userId) => {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM totpAttempts WHERE userId = ?', [userId], function (err) {
      if (err)
        return reject(err);
      resolve(this.changes);
    });
  });
};

// Export the functions as an object, so they can be imported and used in other modules.
export default {
  getUserById,
  getUser,
  updateLastTotpStep,
  resetScore,
  registerTotpAttempt,
  clearTotpAttempts
};
