const axios = require('axios');
const qatch = require('await-to-js').default;
const _ = require('lodash');

const { settings } = require('../utils.js');

const apiRootUrl = 'https://powellriver.civicweb.net/api/';
const logonUrl = 'https://powellriver.civicweb.net/Services/SecurityService.svc/security/logon';

let sessionToken;

const buildHeaders = () => {
  const headers = {};

  if(sessionToken) {
    headers.CurrentSession = sessionToken;
  }

  return headers;
};

const getSessionToken = async () => {
  const [error, response] = await qatch(axios.post(logonUrl, {
    UserName: settings.iCompass.username,
    Password: settings.iCompass.password,
  }));

  if(error) {
    console.error('Error logging in to iCompass: ', error);
    throw error;
  }

  const data = response.data;
  if(!data || !data.Authenticated) {
    console.error('Could not login to iCompass: ', response);
    throw error;
  }

  let token;
  response.headers['set-cookie'].forEach((c) => {
    const value = c.match(/CurrentSession=(.+?);/);
    if(!value) return;
    token = value[1];
  });

  console.log('Successfully authenticated into iCompass.');
  return token;
};

const getChildList = async (id) => {
  const url = `${apiRootUrl}document/${id}/getchildlist?includedocuments=true`;
  const [error, response] = await qatch(axios.get(url, { headers: buildHeaders() }));

  if(error) {
    console.error('Error in iCompass getChildList: ', error);
    throw error;
  }

  return response.data;
};

module.exports = {
  iCompassDocs: async (root, args, { user, db }, info) => {
    // sessionToken = await getSessionToken();
    const rootFolder = await getChildList(0);

    console.log(rootFolder);


    return [{ id: '123', title: 'asdfddd' }];
  },
};
