const query = `
  query User($where: UserWhereUniqueInput!){
    user(where: $where) {
      id
      name
      email
      lastLogin
      roles {
        id
        name
        title
        description
        permissions {
          id
          name
          title
          description
        }
        roles {
          id
          name
          title
          description
          permissions {
            id
            name
            title
            description
          }
          roles {
            id
            name
            title
            description
            permissions {
              id
              name
              title
              description
            }
            roles {
              id
              name
              title
              description
              permissions {
                id
                name
                title
                description
              }
              roles {
                id
                name
                title
                description
                permissions {
                  id
                  name
                  title
                  description
                }
              }
            }
          }
        }
      }
    }
  }
`;

module.exports = { userQuery: query };
