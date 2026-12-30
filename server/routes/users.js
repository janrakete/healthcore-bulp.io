/**
 * =============================================================================================
 * Routes for Users
 * ================
 */

const router   = require("express").Router();
const userAuth = require("../libs/auth/userAuth");

/**
 * @swagger
 * /users:
 *   get:
 *     summary: List user accounts
 *     description: Retrieves user accounts without password hashes.
 *     tags:
 *       - Users
 *     responses:
 *       "200":
 *         description: User accounts retrieved successfully.
 */
router.get("/", function (request, response) {
   const users = database.prepare("SELECT userID, username, active FROM users ORDER BY userID").all();
   let data    = {};

   data.status = "ok";
   data.users  = users;

   return common.sendResponse(response, data, "Server route 'Users'", "GET Request");
});

/**
 * @swagger
 * /users:
 *   post:
 *     summary: Create a user account
 *     description: Creates a user account with the supplied username and password.
 *     tags:
 *       - Users
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - password
 *             properties:
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *                 format: password
 *     responses:
 *       "200":
 *         description: User account created.
 *       "400":
 *         description: User data is invalid, the username already exists, or account creation failed.
 */
router.post("/", async function (request, response) {
   let data       = {};

   try {
      const user = await userAuth.userCreate(
         request.body?.username,
         request.body?.password
      );

      data.status = "ok";
      data.user   = user;
      return common.sendResponse(response, data, "Server route 'Users'", "POST Request");
   }
   catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
         data.status = "error";
         data.error  = "Username already exists.";
         return common.sendResponse(response, data, "Server route 'Users'", "POST Request");
      }

      if (error.message.startsWith("Username must") || error.message.startsWith("Password must")) { // These messages originate in credentialsValidate() and describe invalid username or password input. Forward them directly to the client instead of returning the generic user creation error.
         data.status = "error";
         data.error  = error.message;
         return common.sendResponse(response, data, "Server route 'Users'", "POST Request");
      }

      data.status = "error";
      data.error  = "User creation failed.";
      return common.sendResponse(response, data, "Server route 'Users'", "POST Request");
   }
});

/**
 * @swagger
 * /users/{userID}:
 *   patch:
 *     summary: Change a user password or active status
 *     description: Updates either the password or active status of a user account.
 *     tags:
 *       - Users
 *     parameters:
 *       - in: path
 *         name: userID
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               active:
 *                 type: boolean
 *               password:
 *                 type: string
 *                 format: password
 *     responses:
 *       "200":
 *         description: User account updated.
 *       "400":
 *         description: User ID or update is invalid, the account was not found, or the update failed.
 */
router.patch("/:userID", async function (request, response) {
   const userID   = Number(request.params.userID);
   
   const payload  = request.body;
   const active   = payload.active;
   const password = payload.password;

   let data       = {};

   if (!Number.isSafeInteger(userID) || userID < 1 || (active === undefined && password === undefined) || (active !== undefined && typeof active !== "boolean") || (active !== undefined && password !== undefined)) {
      data.status = "error";
      data.error  = "Provide a valid user ID and either active or password.";
      return common.sendResponse(response, data, "Server route 'Users'", "PATCH Request");
   }

   try {
      const updated = active === undefined ? await userAuth.passwordSet(userID, password) : userAuth.userActiveSet(userID, active);

      if (!updated) {
         data.status = "error";
         data.error  = "User not found.";
         return common.sendResponse(response, data, "Server route 'Users'", "PATCH Request");
      }

      data.status = "ok";
      return common.sendResponse(response, data, "Server route 'Users'", "PATCH Request");
   }
   catch (error) {
      if (error.message.startsWith("Password must")) {
         data.status = "error";
         data.error  = error.message;
         return common.sendResponse(response, data, "Server route 'Users'", "PATCH Request");
      }

      data.status = "error";
      data.error  = "User update failed.";
      return common.sendResponse(response, data, "Server route 'Users'", "PATCH Request");
   }
});

module.exports = router;
