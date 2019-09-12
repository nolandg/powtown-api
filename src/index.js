const express = require('express');
const { applyMiddleware } = require('graphql-middleware');
const { makeExecutableSchema } = require('graphql-tools');
const { ApolloServer } = require('apollo-server-express');
const { importSchema } = require('graphql-import');
const path = require('path');
const { Prisma } = require('prisma-binding');
const nodemailer = require('nodemailer');
const postmarkTransport = require('nodemailer-postmark-transport');
const userAgentParser = require('ua-parser-js');
const fs = require('fs');
const _ = require('lodash');
const fileUpload = require('express-fileupload');
const cors = require('cors');
const buildFileUploadEndpoint = require('./buildFileUploadEndpoint');

const { settings } = require('./utils.js');
const { generatePermissionsMiddleware, getUser } = require('./auth');
const { resolvers } = require('./resolvers');

const postmarkTransporter = nodemailer.createTransport(postmarkTransport({
  auth: {
    apiKey: settings.postmarkApiToken,
  },
}));

const mailer = {
  message: {
    from: 'noland@advancedwebapps.ca',
    templateModel: {
      product_name: 'Powell River City Website',
      product_url: 'https://powellriver.ca',
      sender_name: 'Powell River City Website Bot',
      company_name: 'City of Powell River',
      company_address: '6910 Duncan St; Powell River, BC; V8A 1V4',
    },
  },
  transport: postmarkTransporter,
};

const db = new Prisma({
  typeDefs: 'src/generated/prisma.graphql',
  endpoint: 'http://localhost:4466/powtown-graphql-api/v1',
});

const graphqlAuthentication = {
  secret: settings.jwtAuthSecret,
  mailer,
  tokenCookieName: 'lapki_auth_token2',
  mailAppUrl: settings.rootUrl,
  requiredConfirmedEmailForLogin: false,
  allowUninvitedSignUps: false,
};

const typeDefs = importSchema(path.resolve('src/schema/schema.graphql'));
fs.writeFileSync(path.resolve('src/schema/generated_merged_typdefs.graphql'), typeDefs);
const schema = makeExecutableSchema({
  typeDefs,
  resolvers,
  resolverValidationOptions: {
    requireResolversForResolveType: false,
  },
});

const permissionsMiddleware = generatePermissionsMiddleware();

const middleware = {
  // Role: {
  //   permissions: (resolve, parent, args, ctx, info) => {
  //     console.log('Returning perms...');
  //     return [{ name: 'one' }, { name: 'two' }];
  //   },
  // },
};

const schemaWithMiddleware = applyMiddleware(schema, permissionsMiddleware, middleware);

// schemaWithMiddleware = transformSchema(schemaWithMiddleware, [
//   {
//     transformRequest: (request) => {
//       console.log('Transforming request...');
//       return request;
//     },
//   },
// ]);

// Check if we have permissions middleware for ALL resolvers
let missingPermissionsCount = 0;
['Mutation', 'Query'].forEach(rootKey => _.forEach(resolvers[rootKey], (value, key) => {
  if (!permissionsMiddleware[rootKey][key]) {
    console.warn(`Resolver "${rootKey}.${key}" is missing a permissions middleware.`);
    missingPermissionsCount += 1;
  }
}));
if (missingPermissionsCount) {
  throw new Error(`There are ${missingPermissionsCount} resolvers without permissions middleware!`);
}

const server = new ApolloServer({
  maxFieldSize: 100e+6,
  maxFileSize: 20e6,
  maxFiles: 10,
  schema: schemaWithMiddleware,
  context: async ({ req: request, res: response }) => {
    const user = await getUser(request, db, graphqlAuthentication);
    const userAgent = userAgentParser(request.headers['user-agent']);

    graphqlAuthentication.mailer.message = {
      ...graphqlAuthentication.mailer.message,
      to: user.email,
    };
    graphqlAuthentication.mailer.message.templateModel = {
      ...graphqlAuthentication.mailer.message.templateModel,
      operating_system: userAgent.os.name,
      browser_name: userAgent.browser.name,
      name: user.name,
    };

    return {
      request,
      response,
      db,
      graphqlAuthentication,
      user,
      settings,
    };
  },
});

const app = express();

server.applyMiddleware({
  app,
  cors: {
    origin: settings.corsOrigin,
    credentials: true,
    allowedHeaders: ['Authorization', 'Origin', 'X-Requested-With', 'Content-Type', 'Accept'],
  },
  bodyParserConfig: {
    limit: '1mb',
  },
});

app.use(
  '/uploads/xhr-upload',
  cors({
    origin: settings.corsOrigin,
    credentials: true,
    allowedHeaders: ['Authorization', 'Origin', 'X-Requested-With', 'Content-Type', 'Accept'],
  }),
  fileUpload({
    abortOnLimit: true,
    responseOnLimit: 'File is too big.',
    limits: {
      fileSize: 50 * 1024 * 1024, // 50MB
      files: 5,
    },
  }),
  buildFileUploadEndpoint(settings),
);

const expressServer = app.listen({ port: 4000 }, () => console.log(`Server ready at http://localhost:4000${server.graphqlPath}`));

expressServer.setTimeout(1000 * 60 * 5);
